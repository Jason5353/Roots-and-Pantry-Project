// Shared email wording: the company line, and an HTML version of a plain-text email with that line in small text.
export const COMPANY = 'Roots & Pantry is a trading name of BMS Cyber Defence Ltd, registered in England and Wales, company number 14975379.';

const escHtml = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// HTML copy of an email (for pasting into Zoho, and for emails the app sends): same text, company line in 8pt.
export function emailHtml(text) {
  const i = text.lastIndexOf(COMPANY);
  const main = i >= 0 ? text.slice(0, i) : text;
  const toHtml = (t) => escHtml(t).replace(/\n/g, '<br>');
  return `<div style="font-family:Arial,sans-serif;font-size:11pt">${toHtml(main)}${i >= 0 ? `<span style="font-size:8pt;color:#56607A">${escHtml(COMPANY)}</span>` : ''}</div>`;
}


export const SITE_URL = 'https://rootsandpantry.co.uk/';
export const HOW_IT_WORKS = 'https://rootsandpantry.co.uk/how-it-works/';
export const esc = escHtml;

// Branded email (option C, Jason 29 Nov): white body, then a ~100px cream footer with the logo tile,
// name, tagline and one sprig, then the company line. Colours and words are real HTML, so it still reads
// when pictures are blocked; only the logo tile and sprig are small images from the app.
export function brandedEmail(origin, bodyHtml) {
  const font = 'font-family:Arial,Helvetica,sans-serif';
  return `<!doctype html><html lang="en-GB"><body style="margin:0;padding:0;background:#F4F1EA">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F4F1EA"><tr><td align="center" style="padding:20px 10px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:14px;overflow:hidden">
<tr><td style="padding:26px 28px 10px;${font};font-size:15px;line-height:1.6;color:#1E2A4A">${bodyHtml}</td></tr>
<tr><td style="background:#FDF3D0;padding:0 22px;height:100px">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
    <td width="56" style="padding:22px 14px 22px 0;vertical-align:middle"><a href="${SITE_URL}" style="text-decoration:none"><img src="${origin}/email/mark.png" width="56" height="56" alt="R&amp;P" style="display:block;border-radius:10px;background:#1F7A4D;color:#ffffff;${font};font-size:14px;font-weight:bold"></a></td>
    <td style="vertical-align:middle;${font};color:#1E2A4A">
      <div style="font-size:20px;font-weight:900;line-height:1.2"><a href="${SITE_URL}" style="color:#1E2A4A;text-decoration:none">Roots <span style="color:#C0281A">&amp;</span> Pantry</a></div>
      <div style="font-family:'Segoe Print','Bradley Hand','Comic Sans MS',cursive;font-size:15px;color:#1F7A4D;line-height:1.4">Family recipes, local food</div>
      <div style="font-size:11px;color:#4A5268;line-height:1.5">Free family recipe app · <b style="color:#C0281A">exclusive deals</b> from local producers · <a href="${HOW_IT_WORKS}" style="color:#1E2A4A">How it works</a> · <a href="${SITE_URL}" style="color:#1E2A4A">rootsandpantry.co.uk</a></div>
    </td>
    <td width="70" align="right" style="vertical-align:top;padding-top:30px"><img src="${origin}/email/sprig.png" width="70" height="26" alt="" style="display:block"></td>
  </tr></table>
</td></tr>
</table>
<p style="max-width:600px;margin:10px auto 0;${font};font-size:11px;color:#56607A;line-height:1.5">${escHtml(COMPANY)}</p>
</td></tr></table></body></html>`;
}

// Plain text -> body HTML for brandedEmail: paragraphs on blank lines, <br> on single line breaks,
// web addresses and email addresses made into links. The company line is dropped (the footer adds it).
export function textToHtml(text) {
  const body = String(text).replace(COMPANY, '').trim();
  const link = (t) => t
    .replace(/https?:\/\/[^\s<]+[^\s<.,;:!?)"']/g, (u) => `<a href="${u}" style="color:#1E2A4A;word-break:break-all">${u}</a>`)
    .replace(/(^|[\s(])([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/g, (m, pre, e) => `${pre}<a href="mailto:${e}" style="color:#1E2A4A">${e}</a>`);
  return body.split(/\n{2,}/).map((para) => `<p style="margin:0 0 14px">${link(escHtml(para)).replace(/\n/g, '<br>')}</p>`).join('\n');
}
