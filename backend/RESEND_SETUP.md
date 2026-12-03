# Password reset email setup

Whisper sends password-reset codes using [Resend](https://resend.com).

1. Create a free Resend account and create an API key with **Sending access**.
2. In Resend, verify a domain you own. For testing only, Resend can send to the
   email address used to create the account.
3. In Render → backend service → Environment, add:

   ```text
   RESEND_API_KEY=re_...
   RESEND_FROM_EMAIL=Whisper <support@your-verified-domain.com>
   ```

4. Save and redeploy the backend.

Never commit the API key. Password reset codes expire after 15 minutes, can be
tried at most five times, and requests are rate-limited to one per minute.
