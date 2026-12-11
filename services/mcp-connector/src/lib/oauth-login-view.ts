export type OAuthLoginView = {
  txnId: string; loginNonce?: string; signupUrl: string | null; method?: "email" | "code" | "password";
  email?: string; error?: string; notice?: string; retryAfter?: number; expired?: boolean;
};
function escape(value: string): string {
  return value.replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]!));
}

/** Server-rendered forms: no credential is retained in markup or browser storage. */
export function renderOAuthLogin(input: OAuthLoginView): string {
  const method = input.method ?? "email";
  const hidden = `<input type="hidden" name="txn" value="${escape(input.txnId)}"><input type="hidden" name="login_nonce" value="${escape(input.loginNonce ?? "")}">`;
  const email = escape(input.email ?? "");
  const retry = Math.max(0, Math.ceil(input.retryAfter ?? 0));
  const error = input.error ? `<p id="feedback" role="alert" tabindex="-1">${escape(input.error)}</p>` : "";
  const notice = input.notice ? `<p role="status" class="notice">${escape(input.notice)}</p>` : "";
  const modeLink = (mode: string, label: string) => `<a class="method" href="/oauth/login?txn=${encodeURIComponent(input.txnId)}&amp;method=${mode}">${label}</a>`;
  const emailField = `<label for="email">Email</label><input id="email" name="email" type="email" autocomplete="username" maxlength="254" value="${email}" required ${input.error ? "" : "autofocus"}>`;
  const content = input.expired ? `<h1>Start this connection again</h1><p>This sign-in link has expired. Return to your AI app and connect SpineWorkspace again.</p>`
    : `${method === "code" ? '<h1>Check your email</h1>' : '<h1>Sign in to connect your AI app</h1>'}
      <p>First verify your identity. You’ll review what this app can access before connecting.</p>${error}${notice}
      ${method === "code" ? `<p class="address">Enter the six-digit code for <strong>${email}</strong>.</p>
        <form method="POST" action="/oauth/login">${hidden}<input type="hidden" name="action" value="verify-code">
          <label for="code">Sign-in code</label><input id="code" name="code" type="text" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9 ]{6,12}" maxlength="12" required ${input.error ? "" : "autofocus"}>
          <button type="submit">Verify and continue</button></form>
        <form method="POST" action="/oauth/login">${hidden}<input type="hidden" name="action" value="send-code">
          <button class="secondary" type="submit" data-resend data-wait="${retry}" ${retry ? "disabled" : ""}>${retry ? `Send another code in ${retry}s` : "Send another code"}</button>
          ${retry ? `<noscript><p>After ${retry} seconds, reload this page to send another code.</p></noscript>` : ""}</form>
        <div class="methods">${modeLink("email", "Use another email")}${modeLink("password", "Use a password instead")}</div>`
        : `<form method="POST" action="/oauth/login">${hidden}<input type="hidden" name="action" value="${method === "password" ? "password" : "send-code"}">${emailField}
          ${method === "password" ? '<label for="password">Password</label><input id="password" name="password" type="password" autocomplete="current-password" required>' : ""}
          <button type="submit">${method === "password" ? "Sign in" : "Email me a sign-in code"}</button></form>
          <div class="methods">${method === "password" ? modeLink("email", "Use an email code instead") : modeLink("password", "Use a password instead")}</div>`}
      <p class="footnote">You’ll review permissions next. Signing in does not connect your AI app.</p>
      <p class="footnote">New here? ${input.signupUrl ? `<a href="${escape(input.signupUrl)}">Create and verify an account</a>` : "Create and verify an account in the workbench"}, then restart this connection.</p>`;
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="referrer" content="same-origin"><title>Sign in to connect | SpineWorkspace</title>
    <style>
      *{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;background:#f2f5fa;color:#102746;font:16px/1.55 system-ui,sans-serif}
      main{width:100%;max-width:440px;background:#fff;border:1px solid #d4deea;border-radius:20px;padding:32px;box-shadow:0 16px 48px #1027460c}.brand{font-size:15px;font-weight:750;letter-spacing:.02em;color:#143f79;margin:0 0 30px}
      h1{font-size:28px;line-height:1.2;letter-spacing:-.025em;margin:0 0 14px}p{color:#455b74;margin:12px 0 22px}label{display:block;font-size:14px;font-weight:650;margin:18px 0 7px}
      input,button{width:100%;min-height:48px;border-radius:9px;font:inherit}input{border:1px solid #8f9fb3;padding:11px 13px;color:#102746;background:#fff}button{margin-top:22px;border:1px solid #153f7e;background:#153f7e;color:white;padding:11px 14px;font-weight:650;cursor:pointer}
      input:focus-visible,button:focus-visible,a:focus-visible{outline:3px solid #467bd0;outline-offset:3px}button:disabled{cursor:wait;background:#e9eef5;color:#455b74;border-color:#d4deea}.secondary{margin-top:12px;background:#fff;color:#153f7e}
      a{color:#153f7e;text-underline-offset:3px}.methods{display:flex;flex-wrap:wrap;gap:8px 20px;margin-top:16px}.method{display:inline-flex;align-items:center;min-height:44px;font-size:14px}.footnote{font-size:13px;margin-top:22px;margin-bottom:0}
      [role=alert]{border:1px solid #e0b4b4;background:#fff5f5;color:#7d2424;border-radius:9px;padding:12px;font-size:14px}.notice{background:#eef4fb;padding:12px;border-radius:9px;font-size:14px}.address{overflow-wrap:anywhere;font-size:14px}#code{text-align:center;letter-spacing:.25em;font-size:22px}
      @media(max-width:480px){body{padding:16px}main{padding:24px}h1{font-size:26px}}
    </style></head><body><main><div class="brand">SpineWorkspace</div>${content}</main>
    <script>const feedback=document.getElementById('feedback');if(feedback)feedback.focus();const resend=document.querySelector('[data-resend]');if(resend){let left=Number(resend.dataset.wait);if(left>0){const timer=setInterval(()=>{left--;resend.textContent=left>0?'Send another code in '+left+'s':'Send another code';if(left<=0){resend.disabled=false;clearInterval(timer)}},1000)}}const code=document.getElementById('code');if(code){code.addEventListener('paste',event=>{const digits=event.clipboardData.getData('text').replace(/\\D/g,'').slice(0,6);if(digits){event.preventDefault();code.value=digits}})}</script></body></html>`;
}
