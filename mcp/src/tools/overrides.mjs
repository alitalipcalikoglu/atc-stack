// Hand-decided behaviour on top of the generated operation tools, keyed by operationId. Each entry
// can drop input fields (`omit`), force body fields (`body`), filter the response (`output`) and add
// to the description. Everything else comes from the operation's own contract.

/** Response keys that may carry a secret; removed from every atc-auth and webhook-subscription result. */
const SECRET_KEY = /(password|hash|secret|totp|recovery|token|otp|salt)/i;

/** Deep copy without secret-looking keys. @param {unknown} v @returns {unknown} */
export function withoutSecrets(v) {
  if (Array.isArray(v)) return v.map(withoutSecrets);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).filter(([k]) => !SECRET_KEY.test(k) || k === 'passwordChangedAt').map(([k, x]) => [k, withoutSecrets(x)]));
  return v;
}

/** @type {Record<string, { omit?: string[], body?: Record<string, unknown>, output?: (data: any) => unknown, description?: string, summary?: (data: any) => string }>} */
export const OVERRIDES = {
  'atc-auth.users.list': { output: withoutSecrets, description: 'Never returns password hashes, tokens or TOTP data.' },
  'atc-auth.users.get': { output: withoutSecrets, description: 'Never returns password hashes, tokens or TOTP data.' },
  'atc-auth.sessions.list': { output: withoutSecrets, description: 'Session metadata only; refresh tokens are never returned.' },
  'atc-auth.events.list': { output: withoutSecrets },
  'atc-webhook-out.subscriptions.create': { output: withoutSecrets, description: 'The signing secret is not returned here; read or rotate it in the console.' },
  'atc-webhook-out.subscriptions.get': { output: withoutSecrets },
  'atc-webhook-out.subscriptions.list': { output: withoutSecrets },
  'atc-webhook-out.subscriptions.patch': { output: withoutSecrets },
  // The PDF is stored in atc-media; the result is the file reference, never the bytes.
  'atc-render.render.create': { omit: ['store'], body: { store: true }, description: 'The document is always stored in atc-media; the result references the stored file.' },
  // PUT replaces the whole list; read the current one first (indexes.get) so it can be restored with another PUT.
  'atc-search.indexes.synonyms': { description: 'Replaces the whole synonym list of the index; read the current one with indexes.get first so it can be restored.' },
  'atc-search.indexes.stopwords': { description: 'Replaces the whole stop-word list of the index; read the current one with indexes.get first so it can be restored.' },
  'atc-export.schedules.create': { description: 'Creates a recurring export: cron evaluated in the IANA `timezone` (required, e.g. Europe/Berlin or UTC) and `catchUp` (required: none skips runs missed while the service was down, one fires the missed schedule once, all fires every missed occurrence, newest 100). Personal-data sources need an admin key. Pause it with schedules.update (enabled: false); deleting is not available here.' },
  'atc-export.exports.download': { description: 'Returns a short-lived signed URL, not the file.' },
  // Off-session charging (customerId + paymentMethodId) and manual authorisation move or hold real
  // money with no browser step; they stay out of the tool like capture and refunds (tool-policy.mjs).
  'atc-payments.payments.create': { omit: ['customerId', 'paymentMethodId', 'capture'], description: 'Requires idempotencyKey: the same key with the same body returns the same payment. Confirm the payment in the browser with the returned clientSecret. Saved payment methods, off-session charges and manual capture are not available here.' },
  // Changing the algorithm drops the policy's counters and overrides, which cannot be undone; the console does it.
  'atc-ratelimit.policies.patch': { omit: ['algorithm'], description: 'The algorithm cannot be changed here (it drops counters and overrides); limits, capacity, refill, drain and dryRun can.' },
  // A new domain makes the old short URL stop working and password: null removes the protection; a password is a secret that must not pass through a tool call.
  'atc-shortlink.links.patch': { omit: ['domain', 'password'], description: 'The domain and the password cannot be changed here (a new domain stops the old short URL working; a password is a secret, and null would remove the protection); do that in the console.' },
  // alerts.webhookUrl sends every alert to a URL the agent names (a URL can carry a credential); recurrence creates windows that only delete (not a tool) can stop.
  'atc-status.monitors.upsert': { omit: ['alerts'], description: 'Alert routing (alerts) cannot be set here; do that in the console.' },
  'atc-status.maintenance.create': { omit: ['recurrence'], description: 'Recurring windows (recurrence) cannot be created here, because ending a series means deleting it; do that in the console.' },
};
