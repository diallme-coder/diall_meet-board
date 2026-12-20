# Security incident runbook

Everyone with Security Center access follows this. Record every step as a note on the incident.

1. **Triage (within 1 hour for High/Critical).** Open the incident, read the related events, set status to *Investigating* and assign yourself.
2. **Contain.**
   - Account takeover or suspicious sign-in: in Users, suspend the account and sign out all its sessions; ask the owner to reset their password and set up two-factor.
   - Malware: the file was already refused. Check the uploader's other files; suspend the account if it looks deliberate.
   - Privilege change you didn't expect: remove the role or scope at once (passkey check), then review the audit trail for that person.
   - Brute force or credential stuffing: lockouts are automatic. If it continues, turn on Vercel Attack Challenge Mode and add the network to the firewall.
   - Audit log check failed: don't change anything; export the audit trail and the incident, and contact the Super Admin and Supabase support.
3. **Children's data.** If a student's information may have been seen by someone who shouldn't have it, tell the Super Admin immediately: parents and, where the law requires it, authorities must be told within the legal deadline.
4. **Resolve.** Set *Contained*, then *Resolved* or *False positive* with a note explaining what happened and what changed.
5. **Learn.** For High/Critical, write a short review within 5 days: timeline, cause, what will stop it happening again.

Never paste passwords, tokens or children's personal details into incident notes.
