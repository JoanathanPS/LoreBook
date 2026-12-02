# Supabase auth email templates

Paste each file into Supabase → Authentication → Emails → Templates (Message body), with these subjects:

| Template | File | Subject |
|---|---|---|
| Confirm sign up | confirm-signup.html | Confirm your LoreBook account |
| Invite user | invite-user.html | You're invited to LoreBook |
| Magic link or OTP | magic-link.html | Your LoreBook sign-in link |
| Change email address | change-email.html | Confirm your new LoreBook email |
| Reset password | reset-password.html | Reset your LoreBook password |
| Reauthentication | reauthentication.html | Your LoreBook code |

Links go to `{{ .SiteURL }}/auth/confirm?token_hash=...&type=...` (app/auth/confirm/route.ts), so they show our domain and work on any device. Needs Site URL = https://lorebook.joanathan.in in Authentication → URL Configuration.
The logo loads from https://lorebook.joanathan.in/brand/lore-lockup.png.
