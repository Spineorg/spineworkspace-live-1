import { describe, expect, it, vi } from "vitest";
import {
  syncGmail,
  syncOutlook,
  syncSlack,
  syncHubSpot,
  syncSalesforce,
  syncStripe,
  syncJira,
  syncLinear,
  syncZendesk,
  syncZoom,
} from "./sync-adapters";

describe("Operational Business Field Extraction Across Connectors", () => {
  it("syncGmail extracts first-class email business fields (sender, recipient, subject, body, attachments)", async () => {
    const mockMessage = {
      id: "msg_123",
      threadId: "thread_456",
      historyId: "hist_789",
      snippet: "Meeting notes from the executive briefing...",
      payload: {
        headers: [
          { name: "From", value: "Alice Smith <alice@acme.com>" },
          { name: "To", value: "bob@spineworkspace.com, carol@spineworkspace.com" },
          { name: "Cc", value: "dan@spineworkspace.com" },
          { name: "Subject", value: "Q3 Renewal Discussion" },
          { name: "Date", value: "2026-03-30T10:00:00Z" },
        ],
        parts: [
          {
            filename: "proposal_q3.pdf",
            mimeType: "application/pdf",
            body: { size: 102400, attachmentId: "att_1" },
          },
        ],
      },
      labelIds: ["INBOX", "STARRED"],
    };

    const connector = {
      getMessagesForSync: vi.fn().mockResolvedValue({
        messages: [mockMessage],
        next_cursor: "cur_2",
      }),
      extractBody: vi.fn().mockReturnValue("Full email body content regarding Q3 Renewal"),
    };

    const res = await syncGmail(connector, { limit: 10 });
    expect(res.entities).toHaveLength(1);
    const email = res.entities[0];

    expect(email.entity_type).toBe("email");
    expect(email.name).toBe("Q3 Renewal Discussion");
    expect(email.data.subject).toBe("Q3 Renewal Discussion");
    expect(email.data.sender_name).toBe("Alice Smith");
    expect(email.data.sender_email).toBe("alice@acme.com");
    expect(email.data.recipient_emails).toEqual([
      "bob@spineworkspace.com",
      "carol@spineworkspace.com",
    ]);
    expect(email.data.cc_emails).toEqual(["dan@spineworkspace.com"]);
    expect(email.data.body).toBe("Full email body content regarding Q3 Renewal");
    expect(email.data.has_attachments).toBe(true);
    expect(email.data.attachments).toHaveLength(1);
    expect(email.data.attachments[0].filename).toBe("proposal_q3.pdf");
    expect(email.data.folder).toBe("inbox");
    expect(email.data.is_starred).toBe(true);
  });

  it("syncOutlook extracts first-class email business fields", async () => {
    const connector = {
      getMessages: vi.fn().mockResolvedValue({
        value: [
          {
            id: "out_msg_1",
            subject: "Product Feedback Call",
            from: {
              emailAddress: { name: "Sarah Connor", address: "sarah@cyberdyne.com" },
            },
            toRecipients: [{ emailAddress: { address: "nirmal@spineworkspace.com" } }],
            bodyPreview: "Let's review the customer journey map tomorrow.",
            body: {
              contentType: "text",
              content: "Let's review the customer journey map tomorrow at 10 AM.",
            },
            receivedDateTime: "2026-03-30T14:30:00Z",
            isRead: true,
            hasAttachments: false,
          },
        ],
      }),
    };

    const res = await syncOutlook(connector, { limit: 10 });
    expect(res.entities).toHaveLength(1);
    const email = res.entities[0];

    expect(email.entity_type).toBe("email");
    expect(email.data.subject).toBe("Product Feedback Call");
    expect(email.data.sender_name).toBe("Sarah Connor");
    expect(email.data.sender_email).toBe("sarah@cyberdyne.com");
    expect(email.data.recipient_emails).toEqual(["nirmal@spineworkspace.com"]);
    expect(email.data.body).toContain("Let's review the customer journey map");
    expect(email.data.is_read).toBe(true);
  });

  it("syncSlack syncs channels, chat messages with reactions, and chat users", async () => {
    const connector = {
      getChannels: vi.fn().mockResolvedValue({
        channels: [{ id: "C001", name: "deal-enterprise-acme", is_private: false, num_members: 8 }],
      }),
      getMessages: vi.fn().mockResolvedValue({
        messages: [
          {
            ts: "1711800000.000100",
            user: "U123",
            username: "alex_sales",
            text: "Acme just agreed to the 3-year term sheet! :tada:",
            reactions: [{ name: "tada", count: 5, users: ["U1", "U2"] }],
          },
        ],
      }),
      getUsers: vi.fn().mockResolvedValue({
        members: [
          {
            id: "U123",
            name: "alex_sales",
            profile: { real_name: "Alex Mercer", email: "alex@spineworkspace.com" },
          },
        ],
      }),
    };

    const res = await syncSlack(connector, { limit: 10 });
    const channel = res.entities.find((e) => e.entity_type === "chat_channel");
    const message = res.entities.find((e) => e.entity_type === "chat_message");
    const user = res.entities.find((e) => e.entity_type === "chat_user");

    expect(channel).toBeDefined();
    expect(channel?.name).toBe("deal-enterprise-acme");

    expect(message).toBeDefined();
    expect(message?.data.channel_name).toBe("deal-enterprise-acme");
    expect(message?.data.user_name).toBe("alex_sales");
    expect(message?.data.content).toBe("Acme just agreed to the 3-year term sheet! :tada:");
    expect(message?.data.reactions).toEqual([{ emoji: "tada", count: 5, users: ["U1", "U2"] }]);

    expect(user).toBeDefined();
    expect(user?.data.display_name).toBe("Alex Mercer");
    expect(user?.data.email).toBe("alex@spineworkspace.com");
  });

  it("syncHubSpot populates canonical business fields on contacts, companies, and deals", async () => {
    const connector = {
      getContacts: vi.fn().mockResolvedValue({
        results: [
          {
            id: "c_1",
            properties: {
              firstname: "John",
              lastname: "Doe",
              email: "john.doe@enterprise.com",
              phone: "+1-555-0199",
              jobtitle: "VP of Engineering",
              company: "Enterprise Corp",
              lifecyclestage: "opportunity",
            },
          },
        ],
      }),
      getCompanies: vi.fn().mockResolvedValue({
        results: [
          {
            id: "comp_1",
            properties: {
              name: "Enterprise Corp",
              domain: "enterprise.com",
              industry: "Software",
              numberofemployees: "250",
              annualrevenue: "15000000",
            },
          },
        ],
      }),
      getDeals: vi.fn().mockResolvedValue({
        results: [
          {
            id: "deal_1",
            properties: {
              dealname: "Enterprise Global Expansion",
              amount: "120000",
              dealcurrencycode: "USD",
              dealstage: "contract_sent",
              hs_deal_stage_probability: "0.85",
              closedate: "2026-04-15",
              pipeline: "enterprise_sales",
              hubspot_owner_id: "owner_99",
            },
          },
        ],
      }),
    };

    const res = await syncHubSpot(connector, {});
    const contact = res.entities.find((e) => e.entity_type === "contact");
    const company = res.entities.find((e) => e.entity_type === "account");
    const deal = res.entities.find((e) => e.entity_type === "deal");

    expect(contact?.data.first_name).toBe("John");
    expect(contact?.data.last_name).toBe("Doe");
    expect(contact?.data.title).toBe("VP of Engineering");
    expect(contact?.data.company).toBe("Enterprise Corp");

    expect(company?.data.company_name).toBe("Enterprise Corp");
    expect(company?.data.domain).toBe("enterprise.com");
    expect(company?.data.employee_count).toBe(250);
    expect(company?.data.arr).toBe(15000000);

    expect(deal?.data.deal_name).toBe("Enterprise Global Expansion");
    expect(deal?.data.amount).toBe(120000);
    expect(deal?.data.currency).toBe("USD");
    expect(deal?.data.stage).toBe("contract_sent");
    expect(deal?.data.probability).toBe(0.85);
    expect(deal?.data.expected_close_date).toBe("2026-04-15");
    expect(deal?.data.assigned_to).toBe("owner_99");
  });

  it("syncSalesforce populates canonical business fields", async () => {
    const connector = {
      query: vi.fn().mockImplementation((q: string) => {
        if (q.includes("Account")) {
          return Promise.resolve({
            records: [
              {
                Id: "001xx001",
                Name: "CloudScale Inc",
                Industry: "Technology",
                BillingCountry: "USA",
                NumberOfEmployees: 500,
                Website: "https://cloudscale.io",
              },
            ],
          });
        }
        if (q.includes("Contact")) {
          return Promise.resolve({
            records: [
              {
                Id: "003xx001",
                FirstName: "Diana",
                LastName: "Prince",
                Email: "diana@cloudscale.io",
                Phone: "+1-555-1234",
                Department: "Procurement",
              },
            ],
          });
        }
        if (q.includes("Opportunity")) {
          return Promise.resolve({
            records: [
              {
                Id: "006xx001",
                Name: "CloudScale 500-seat Rollout",
                Amount: 75000,
                StageName: "Negotiation/Review",
                CloseDate: "2026-05-01",
              },
            ],
          });
        }
        return Promise.resolve({ records: [] });
      }),
    };

    const res = await syncSalesforce(connector, {});
    const account = res.entities.find((e) => e.entity_type === "account");
    const contact = res.entities.find((e) => e.entity_type === "contact");
    const opp = res.entities.find((e) => e.entity_type === "opportunity");

    expect(account?.data.company_name).toBe("CloudScale Inc");
    expect(account?.data.employee_count).toBe(500);
    expect(contact?.data.first_name).toBe("Diana");
    expect(contact?.data.last_name).toBe("Prince");
    expect(contact?.data.department).toBe("Procurement");
    expect(opp?.data.deal_name).toBe("CloudScale 500-seat Rollout");
    expect(opp?.data.amount).toBe(75000);
    expect(opp?.data.stage).toBe("Negotiation/Review");
  });

  it("syncStripe populates line items, invoice numbers, amounts, and dates", async () => {
    const connector = {
      getInvoices: vi.fn().mockResolvedValue({
        data: [
          {
            id: "in_12345",
            number: "INV-2026-0089",
            amount_due: 499900,
            currency: "usd",
            status: "paid",
            due_date: 1774886400,
            status_transitions: {
              paid_at: 1774880000,
            },
            lines: {
              data: [
                {
                  description: "Enterprise Workspace Tier - Annual",
                  amount: 499900,
                  quantity: 1,
                },
              ],
            },
          },
        ],
      }),
    };

    const res = await syncStripe(connector, { entityType: "invoice" });
    expect(res.entities).toHaveLength(1);
    const invoice = res.entities[0];

    expect(invoice.data.invoice_number).toBe("INV-2026-0089");
    expect(invoice.data.amount).toBe(4999);
    expect(invoice.data.amount_cents).toBe(499900);
    expect(invoice.data.currency).toBe("usd");
    expect(invoice.data.status).toBe("paid");
    expect(invoice.data.line_items).toHaveLength(1);
    expect(invoice.data.line_items[0].description).toBe("Enterprise Workspace Tier - Annual");
    expect(invoice.data.paid_at).toBeDefined();
  });

  it("syncJira populates tickets with title, description, priority, assignee, due_date", async () => {
    const connector = {
      getIssues: vi.fn().mockResolvedValue({
        issues: [
          {
            id: "10001",
            key: "PROD-402",
            fields: {
              summary: "Implement SAML SSO Integration",
              description: "Customer requires Okta and Entra ID SSO before enterprise rollout.",
              status: { name: "In Progress" },
              priority: { name: "High" },
              assignee: { displayName: "Dev Lead", emailAddress: "dev@spineworkspace.com" },
              duedate: "2026-04-10",
              project: { name: "Core Platform" },
            },
          },
        ],
      }),
    };

    const res = await syncJira(connector, {});
    expect(res.entities).toHaveLength(1);
    const ticket = res.entities[0];

    expect(ticket.entity_type).toBe("ticket");
    expect(ticket.data.title).toBe("Implement SAML SSO Integration");
    expect(ticket.data.subject).toBe("Implement SAML SSO Integration");
    expect(ticket.data.description).toContain("Customer requires Okta and Entra ID SSO");
    expect(ticket.data.priority).toBe("High");
    expect(ticket.data.status).toBe("In Progress");
    expect(ticket.data.assignee).toBe("Dev Lead");
    expect(ticket.data.due_date).toBe("2026-04-10");
    expect(ticket.data.project_name).toBe("Core Platform");
  });

  it("syncLinear populates issue tickets with business context", async () => {
    const connector = {
      getIssues: vi.fn().mockResolvedValue({
        nodes: [
          {
            id: "lin_101",
            identifier: "ENG-88",
            title: "Fix projection engine memory cache invalidation",
            description: "Cache keys should invalidate upon fresh normalizer publish.",
            state: { name: "Done" },
            priority: 1,
            assignee: { name: "Lead Engineer" },
            dueDate: "2026-03-31",
            team: { name: "Architecture" },
          },
        ],
      }),
    };

    const res = await syncLinear(connector, {});
    expect(res.entities).toHaveLength(1);
    const ticket = res.entities[0];

    expect(ticket.entity_type).toBe("ticket");
    expect(ticket.data.title).toBe("Fix projection engine memory cache invalidation");
    expect(ticket.data.description).toBe(
      "Cache keys should invalidate upon fresh normalizer publish."
    );
    expect(ticket.data.status).toBe("Done");
    expect(ticket.data.priority).toBe(1);
    expect(ticket.data.assignee).toBe("Lead Engineer");
    expect(ticket.data.due_date).toBe("2026-03-31");
    expect(ticket.data.team).toBe("Architecture");
  });

  it("syncZendesk populates tickets with subject, description, priority, requester", async () => {
    const connector = {
      getTickets: vi.fn().mockResolvedValue({
        data: [
          {
            id: 8821,
            subject: "Urgent: Webhook failure in US-East-1",
            description: "Endpoints returning 504 gateway timeout since 08:00 UTC",
            status: "urgent",
            priority: "urgent",
            requester_id: 1234,
            assignee_id: 5678,
            organization_id: 9999,
          },
        ],
      }),
    };

    const res = await syncZendesk(connector, { entityType: "ticket" });
    expect(res.entities).toHaveLength(1);
    const ticket = res.entities[0];

    expect(ticket.entity_type).toBe("ticket");
    expect(ticket.data.subject).toBe("Urgent: Webhook failure in US-East-1");
    expect(ticket.data.description).toBe("Endpoints returning 504 gateway timeout since 08:00 UTC");
    expect(ticket.data.priority).toBe("urgent");
    expect(ticket.data.requester_id).toBe(1234);
  });

  it("syncZoom populates meetings with title, start_time, duration_minutes, meeting_url", async () => {
    const connector = {
      getMeetings: vi.fn().mockResolvedValue({
        meetings: [
          {
            id: 987654321,
            topic: "Quarterly Business Review - Global Tech",
            start_time: "2026-04-01T15:00:00Z",
            duration: 60,
            timezone: "America/New_York",
            status: "waiting",
            join_url: "https://zoom.us/j/987654321",
            host_id: "host_zoom_1",
          },
        ],
      }),
    };

    const res = await syncZoom(connector, { entityType: "meeting" });
    expect(res.entities).toHaveLength(1);
    const meeting = res.entities[0];

    expect(meeting.entity_type).toBe("meeting");
    expect(meeting.data.title).toBe("Quarterly Business Review - Global Tech");
    expect(meeting.data.start_time).toBe("2026-04-01T15:00:00Z");
    expect(meeting.data.duration_minutes).toBe(60);
    expect(meeting.data.meeting_url).toBe("https://zoom.us/j/987654321");
    expect(meeting.data.organizer).toBe("host_zoom_1");
  });
});
