# Sign-in email templates (paste into Supabase)

Supabase → **Authentication → Emails → Templates**. A rater's **first** sign-in uses *Confirm signup*; later
sign-ins use *Magic Link*. Paste the same body into **both**, so every sign-in email carries the link **and** a
one-time code. The code can be typed on the sign-in page (any device), and it still works when a university or
Outlook mail scanner (e.g. Microsoft Safe Links) has already opened the one-time link.

**Subject (both):** `Your sign-in link and code – Yorùbá–English MT Evaluation`

**Body (both):**

```html
<h2>Sign in to the Yorùbá–English MT Evaluation</h2>
<p>Use <b>one</b> of the two options below. Both expire after a short time and work once.</p>
<p><b>Option 1:</b> <a href="{{ .ConfirmationURL }}">open the sign-in link</a> on the device you will use for the evaluation.</p>
<p><b>Option 2:</b> on the sign-in page, type this code:</p>
<p style="font-size:24px;font-weight:bold;letter-spacing:4px">{{ .Token }}</p>
<p>If you did not request this email, you can ignore it. Questions: info@dupsys.com</p>
```

Other settings worth checking when raters report missing emails:

* **Authentication → Logs**: shows whether each email was sent, failed or was rate-limited.
* **Authentication → Rate Limits → emails sent per hour**: raise it if many raters sign in at the same time.
* **Authentication → URL Configuration**: *Site URL* and a *Redirect URL* equal to `https://dupsys.github.io/yoruba-mt-eval/`.
* Ask raters to add `info@dupsys.com` as a safe sender and to check Spam/Junk and (university / Microsoft 365) Quarantine.
