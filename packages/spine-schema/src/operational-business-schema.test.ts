import { describe, it, expect } from "vitest";
import {
  type SpineEmail,
  type SpineChatMessage,
  type SpineCalendarEvent,
  type SpineDealRecord,
  type SpineCampaignRecord,
  type SpineRevenueTransaction,
  type SpineRoiTracking,
} from "./operational-business-schema.js";

describe("Operational Business Schema (Real Ground Truth Models)", () => {
  it("validates real Email fields: sender, recipient, subject, preview, body, attachments", () => {
    const email: SpineEmail = {
      id: "em_101",
      subject: "Re: Project Proposal Review - TechCorp Architecture",
      sender_name: "John Smith",
      sender_email: "john@techcorp.com",
      recipient_emails: ["nirmal@spineworkspace.co"],
      cc_emails: ["procurement@techcorp.com"],
      preview: "Thanks for sending over the proposal. We reviewed it with our team and...",
      body: "Thanks for sending over the proposal. We reviewed it with our team and have a few questions about the implementation timeline. Can we schedule a call this week to discuss?",
      folder: "inbox",
      is_read: false,
      is_starred: true,
      has_attachments: true,
      attachments: [
        {
          filename: "techcorp_feedback_redline.pdf",
          mime_type: "application/pdf",
          size_bytes: 456000,
          url: "https://files.spineworkspace.co/attachments/techcorp_feedback_redline.pdf",
        },
      ],
      thread_id: "th_987",
      received_at: "2026-03-05T14:30:00Z",
      extracted_intent: "purchase_interest",
      extracted_sentiment: "positive",
      extracted_action_items: [
        "Schedule follow-up call this week",
        "Clarify implementation timeline",
      ],
    };

    expect(email.sender_email).toBe("john@techcorp.com");
    expect(email.recipient_emails).toContain("nirmal@spineworkspace.co");
    expect(email.attachments).toHaveLength(1);
    expect(email.extracted_action_items).toHaveLength(2);
  });

  it("validates real Slack/Discord Chat Message fields: platform, channel, content, reactions, mentions", () => {
    const chat: SpineChatMessage = {
      id: "msg_201",
      platform: "slack",
      platform_id: "1709650800.001200",
      channel_id: "C08ABCDEF",
      channel_name: "proj-alpha-delivery",
      team_id: "T0123456",
      user_id: "U09999",
      user_name: "Rajesh Kumar",
      user_email: "rajesh@techcorp.in",
      content:
        "@Nirmal Prince Can we push the staging deployment to 4 PM IST? Blocking on API certs.",
      is_bot: false,
      attachments: [],
      reactions: [{ emoji: "white_check_mark", count: 2, users: ["U01111", "U02222"] }],
      mentions: ["U01111"],
      sent_at: "2026-03-05T10:00:00Z",
      urgency: "high",
      extracted_tasks: [
        {
          title: "Push staging deployment to 4 PM IST",
          assignee: "Nirmal Prince",
          due_date: "2026-03-05",
        },
      ],
    };

    expect(chat.platform).toBe("slack");
    expect(chat.channel_name).toBe("proj-alpha-delivery");
    expect(chat.reactions[0]?.emoji).toBe("white_check_mark");
    expect(chat.extracted_tasks?.[0]?.assignee).toBe("Nirmal Prince");
  });

  it("validates real Calendar Event fields: start_time, end_time, attendees, meeting_url, transcript", () => {
    const event: SpineCalendarEvent = {
      id: "cal_301",
      title: "Discovery Call - MuleSoft Architecture & Platform Review",
      description: "Initial scoping call with FinServe VP Engineering",
      event_type: "meeting",
      start_time: "2026-03-06T11:00:00Z",
      end_time: "2026-03-06T12:00:00Z",
      duration_minutes: 60,
      meeting_url: "https://meet.google.com/abc-defg-hij",
      attendees: ["priya.sharma@finserve.com", "nirmal@spineworkspace.co"],
      organizer: "nirmal@spineworkspace.co",
      is_all_day: false,
      transcript_summary:
        "Discussed 6-month retainer scope. Focus on CI/CD and API-led connectivity.",
      action_items: ["Send proposal template by Monday"],
    };

    expect(event.duration_minutes).toBe(60);
    expect(event.attendees).toContain("priya.sharma@finserve.com");
    expect(event.action_items).toHaveLength(1);
  });

  it("validates real CRM Deal & Revenue Transaction fields: values, stages, invoices, currencies", () => {
    const deal: SpineDealRecord = {
      id: "deal_501",
      name: "FinServe Integration Platform Retainer",
      stage: "negotiation",
      value: 6000000,
      currency: "INR",
      probability: 80,
      expected_close_date: "2026-03-31",
      assigned_to: "Nirmal Prince",
      source: "referral",
      notes: "6-month retainer discussion covering API architecture and team coaching",
      external_source: "hubspot",
      external_id: "hs_deal_999",
    };

    const tx: SpineRevenueTransaction = {
      id: "tx_601",
      client_id: "client_finserve",
      amount: 1000000,
      currency: "INR",
      type: "service",
      invoice_number: "INV-2026-003",
      invoice_date: "2026-03-01",
      payment_date: "2026-03-04",
      payment_status: "paid",
      razorpay_id: "pay_rzp_12345",
      description: "Month 1 Advisory Retainer Payment",
    };

    expect(deal.value).toBe(6000000);
    expect(deal.currency).toBe("INR");
    expect(tx.payment_status).toBe("paid");
    expect(tx.invoice_number).toBe("INV-2026-003");
  });

  it("validates real Marketing Campaign & ROI fields: budget, sent, clicked, leads, roi_percentage", () => {
    const campaign: SpineCampaignRecord = {
      id: "cmp_701",
      name: "MuleSoft Architecture LinkedIn Campaign",
      type: "linkedin",
      status: "active",
      target_audience: "Integration Architects, CTOs at mid-large enterprises",
      budget: 50000,
      currency: "INR",
      sent_count: 500,
      opened_count: 125,
      clicked_count: 45,
      leads_generated: 12,
      conversions: 3,
      revenue_generated: 2500000,
      tags: ["mulesoft", "linkedin", "q1"],
    };

    const roi: SpineRoiTracking = {
      id: "roi_801",
      entity_type: "campaign",
      entity_id: campaign.id,
      entity_name: campaign.name,
      period_start: "2026-01-01",
      period_end: "2026-03-31",
      investment: 50000,
      revenue_generated: 2500000,
      leads_generated: 12,
      deals_closed: 3,
      customers_acquired: 2,
      roi_percentage: 4900,
    };

    expect(campaign.leads_generated).toBe(12);
    expect(roi.roi_percentage).toBe(4900);
  });
});
