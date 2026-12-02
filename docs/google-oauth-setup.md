# Nexus Google OAuth Setup

This setup uses the existing browser Supabase client and does not add client secrets to the repository.

## 1. Google Cloud

1. Open Google Cloud Console and select the project that owns the Nexus OAuth client.
2. Configure the OAuth consent screen with the Nexus application name, support email, developer contact, and the minimum identity scopes (`openid`, `email`, `profile`). Keep the app in Testing until the required Google accounts are added, or complete Google verification before broad production use.
3. Create an OAuth Client ID with application type **Web application**.
4. Add the exact Nexus browser origins as authorized JavaScript origins, for example:
   - `http://localhost:5173`
   - The local Vite preview origin actually used by the team
   - The production application origin from `PUBLIC_APP_URL` (currently `https://nexuse-commerce.onrender.com` in `.env.example`; confirm the deployed value before configuring Google)

## 2. Supabase provider

1. In Supabase Dashboard, open Authentication > Providers > Google and enable Google.
2. Copy the Google Client ID and Client Secret into Supabase's provider configuration. Never put the client secret in Vite variables or source control.
3. Add the Supabase provider callback shown by the Supabase dashboard to Google's **Authorized redirect URIs**. It is normally:
   `https://<project-ref>.supabase.co/auth/v1/callback`
   Use the exact project URL displayed by Supabase rather than inventing a project reference.

## 3. Supabase URL configuration

In Authentication > URL Configuration, add only trusted application URLs to the redirect allow list:

- Local origin used for testing, such as `http://localhost:5173`
- The exact production origin, such as `https://nexuse-commerce.onrender.com`

The application sends OAuth callbacks to `/register/login?oauth=1` on the current trusted origin. Payment return destinations are kept in same-tab session storage and are accepted only when they are same-origin relative paths; external URLs and protocol-relative URLs are rejected.

## 4. Application variables

The existing frontend variables are sufficient:

```text
VITE_SUPABASE_URL=<existing Supabase project URL>
VITE_SUPABASE_ANON_KEY=<existing Supabase anonymous key>
PUBLIC_APP_URL=<trusted server-side application origin>
```

No Google secret, service-role key, or new production secret is required in the frontend. Keep `VITE_SUPABASE_ANON_KEY` public by design, but do not expose any server secret in Vite variables.

## 5. Identity and role behavior

Supabase owns the verified Google identity and identity-linking behavior. Configure Supabase's identity-linking policy according to the project's current security policy; do not merge accounts by email in frontend code. The existing database trigger creates a normal `customer` profile for a new Auth user. Google metadata may fill an empty customer name/photo, but it can never set `role`, `status`, or administrator fields. Existing administrator profiles are preserved.

## 6. Manual validation

Use synthetic accounts in a non-production Supabase project to validate:

- New Google customer registration and profile creation.
- Returning Google customer login.
- Existing verified email identity linking according to Supabase provider settings.
- OAuth cancellation and provider errors.
- Payment checkout return state and safe redirect rejection.
- Email/password signup, verification, login, password recovery, and Remember me behavior.
- Desktop/mobile layouts at 320, 360, 390, 430, 768, 1024, and 1440 CSS pixels.

Real Google OAuth cannot be fully validated by source tests alone; it requires a configured non-production Google client and Supabase provider.
