// The exposure decision per service: which operations are MCP tools (by operationId, which is also
// the tool name) and, for every class of write operation that is NOT exposed, one line on why.
// Scope (product decision for 1.19): read tools everywhere, plus SAFE writes -- ones that create or
// update a resource and can be undone by another safe call, or that only queue/start work without
// destroying anything. Nothing destructive or irreversible: no delete, purge, clear, refund,
// cancel, restore, revoke, rotate, key or role changes. atc-auth is read-only and never returns
// secrets; atc-console exposes nothing beyond the atc-stack.status probe.
//
// Writes that reach outside the platform (a first e-mail, a first webhook or scheduled call, a
// payment intent) ARE exposed, because they are the work an operator asks an agent for; every such
// tool carries `openWorldHint: true` and says so in its description (tools.generate.mjs OPEN_WORLD,
// hand-written.mjs for atc-notify.messages.create). What stays excluded is the REPEAT of a delivery
// that already reached a real recipient (notify retry, webhook-out test/replay/redeliver, scheduler
// run): a repeat is not undoable and is not something the agent created.
//
// This file is data, not registration: src/tools/ is still the only place a tool exists.
// tool-catalog.reconcile.mjs copies it into tool-catalog.json and checks both agree.

/** @typedef {{ tools: string[], excluded: { ops: string[], reason: string }[] }} ServicePolicy */

/** @type {Record<string, ServicePolicy>} */
export const POLICY = {
  'atc-gateway': { tools: [], excluded: [] },
  'atc-console': {
    tools: [],
    // The console's new operations (ratelimit blocks and reset, geo tools, shortlink click export) are proxies of service operations; they follow the same exclusions: reset and blocks delete stay out, and the rest is reachable through the services' own tools.
    excluded: [{ ops: ['*'], reason: 'The console is a human admin UI with its own session auth; agents use the services directly.' }],
  },
  'atc-audit': {
    tools: ['atc-audit.events.list', 'atc-audit.events.get', 'atc-audit.stats.get', 'atc-audit.chain.getHead', 'atc-audit.chain.verify', 'atc-audit.anchors.list', 'atc-audit.holds.list'],
    excluded: [
      { ops: ['atc-audit.events.create', 'atc-audit.events.createBatch'], reason: 'The audit log is append-only security history; an agent must not author entries that can never be withdrawn.' },
      { ops: ['atc-audit.events.export'], reason: 'Bulk NDJSON download; use events.list pages instead.' },
      { ops: ['atc-audit.holds.create'], reason: 'A hold is legal state (it keeps rows past retention) and an admin route; a human decides what is held.' },
      { ops: ['atc-audit.holds.delete'], reason: 'Releasing a hold lets retention delete the protected rows; irreversible.' },
      { ops: ['atc-audit.chain.acknowledge'], reason: 'Accepting an event whose hash cannot be proven is an administrator\'s judgement, signed with the anchor key; an agent must not make it.' },
    ],
  },
  'atc-auth': {
    tools: ['atc-auth.users.list', 'atc-auth.users.get', 'atc-auth.sessions.list', 'atc-auth.events.list'],
    excluded: [
      { ops: ['atc-auth.users.create', 'atc-auth.users.patch', 'atc-auth.users.delete', 'atc-auth.users.anonymize'], reason: 'Account changes are identity administration; read-only by decision.' },
      { ops: ['atc-auth.sessions.revokeAll', 'atc-auth.sessions.revokeOne', 'atc-auth.logout'], reason: 'Revoking sessions signs people out and cannot be undone.' },
      { ops: ['atc-auth.users.export'], reason: 'Everything stored about one person (addresses included): a data-subject request for a human.' },
      { ops: ['atc-auth.email.change', 'atc-auth.email.confirm'], reason: 'End-user flows: the first takes a password, the second a mailed token.' },
      { ops: ['atc-auth.login.mfa', 'atc-auth.mfa.setup', 'atc-auth.mfa.enable', 'atc-auth.mfa.disable', 'atc-auth.mfa.recoveryCodes'], reason: 'End-user MFA flows: they need the user\'s own token or code and return secrets.' },
      { ops: ['atc-auth.users.resetMfa', 'atc-auth.devices.forgetAll', 'atc-auth.devices.forgetOne', 'atc-auth.passkeys.remove'], reason: 'Removing a second factor or a remembered device weakens or signs out an account; an administrator decides that in the console.' },
      { ops: ['atc-auth.users.unlock'], reason: 'Lifting a lockout defeats the brute-force guard; an administrator decides that in the console.' },
      { ops: ['atc-auth.login.passkey', 'atc-auth.login.passkeyOptions', 'atc-auth.passkeys.options', 'atc-auth.passkeys.register'], reason: 'End-user WebAuthn ceremonies: they need the browser authenticator and mint sessions.' },
      { ops: ['atc-auth.login', 'atc-auth.refresh', 'atc-auth.introspect'], reason: 'End-user credential flows: they take passwords or tokens and mint secrets.' },
      { ops: ['atc-auth.password.change', 'atc-auth.password.forgot', 'atc-auth.password.reset', 'atc-auth.emailVerification.resend', 'atc-auth.emailVerification.verify'], reason: 'Password and verification flows act for an end user and send mail; forgot/resend must stay enumeration-resistant.' },
    ],
  },
  'atc-backup': {
    tools: ['atc-backup.sources.list', 'atc-backup.sources.get', 'atc-backup.backups.list', 'atc-backup.backups.get', 'atc-backup.stats.get', 'atc-backup.backups.verify', 'atc-backup.sources.wal'],
    excluded: [
      { ops: ['atc-backup.sources.backup'], reason: 'A new backup runs retention, which can delete the oldest kept backup.' },
      { ops: ['atc-backup.backups.restore', 'atc-backup.backups.delete'], reason: 'Restore overwrites files (or a live database); delete is irreversible.' },
      { ops: ['atc-backup.backups.drill'], reason: 'Unpacks the whole backup to a scratch place; heavy file work, run from the console or the schedule.' },
      { ops: ['atc-backup.keys.rekey'], reason: 'Rewrites every backup under the active key and deletes the old media copies; irreversible without the old key.' },
      { ops: ['atc-backup.copies.reconcile'], reason: 'Admin operation over stored data: re-queues missing media copies and reports orphans; run from the console.' },
      { ops: ['atc-backup.backups.copy'], reason: 'Admin retry of the media copy: uploads a whole backup to atc-media; run from the console.' },
      { ops: ['atc-backup.backups.download'], reason: 'Streams a whole database (secrets included) as binary.' },
      { ops: ['atc-backup.backups.import'], reason: 'Registers files on disk as backups after the service lost its records, later subject to retention and restore; an admin recovery step for a human.' },
    ],
  },
  'atc-content': {
    tools: ['atc-content.namespaces.list', 'atc-content.namespaces.get', 'atc-content.keys.list', 'atc-content.keys.get', 'atc-content.releases.list', 'atc-content.releases.get', 'atc-content.stats.get', 'atc-content.bundles.get', 'atc-content.namespaces.create', 'atc-content.namespaces.update', 'atc-content.locales.upsert', 'atc-content.keys.upsert', 'atc-content.keys.history', 'atc-content.comments.list', 'atc-content.reviews.list', 'atc-content.releases.diff', 'atc-content.tm.search', 'atc-content.comments.create', 'atc-content.reviews.assign'],
    excluded: [
      { ops: ['atc-content.values.review'], reason: "Approving translations is a reviewer's judgement; four eyes by design." },
      { ops: ['atc-content.namespaces.delete', 'atc-content.locales.delete', 'atc-content.keys.delete'], reason: 'Deletes are irreversible.' },
      { ops: ['atc-content.releases.publish', 'atc-content.releases.rollback'], reason: 'Changes what every end user is served at once; a human decision in the console.' },
      { ops: ['atc-content.translations.import'], reason: 'Bulk overwrite of a whole locale; not undoable key by key.' },
      { ops: ['atc-content.translations.export'], reason: 'Bulk file download; read keys with keys.list.' },
      { ops: ['atc-content.comments.delete'], reason: 'Irreversible; deleting a comment is limited to its author or an admin, a human call.' },
      { ops: ['atc-content.translations.mt'], reason: 'Sends source text to the external machine-translation provider (MT_URL) and stores pending values; the console does it.' },
    ],
  },
  'atc-export': {
    tools: ['atc-export.sources.list', 'atc-export.exports.list', 'atc-export.exports.get', 'atc-export.stats.get', 'atc-export.exports.download', 'atc-export.exports.create', 'atc-export.exports.retry', 'atc-export.schedules.list', 'atc-export.schedules.get', 'atc-export.schedules.create', 'atc-export.schedules.update'],
    excluded: [
      { ops: ['atc-export.exports.cancel', 'atc-export.exports.delete'], reason: 'Cancel and delete discard work and files irreversibly.' },
      { ops: ['atc-export.schedules.delete'], reason: 'Irreversible; a schedule can be paused with schedules.update (enabled: false) instead.' },
    ],
  },
  'atc-flags': {
    tools: ['atc-flags.environments.list', 'atc-flags.flags.list', 'atc-flags.flags.get', 'atc-flags.flags.getHistory', 'atc-flags.history.list', 'atc-flags.envs.get', 'atc-flags.stats.get', 'atc-flags.evaluate.post', 'atc-flags.flags.create', 'atc-flags.flags.patch', 'atc-flags.changes.list', 'atc-flags.segments.list', 'atc-flags.segments.get'],
    excluded: [
      { ops: ['atc-flags.changes.approve', 'atc-flags.changes.reject'], reason: "Approval of a protected-environment change is a second person's decision; an agent must not make it." },
      { ops: ['atc-flags.flags.delete', 'atc-flags.segments.delete'], reason: 'Irreversible.' },
      { ops: ['atc-flags.segments.create', 'atc-flags.segments.patch'], reason: 'A segment decides who every environment targets, protected ones included, and is not reviewed by the two-person rule.' },
      { ops: ['atc-flags.envs.copy', 'atc-flags.envs.patch'], reason: 'Bulk changes to a whole environment at once.' },
      { ops: ['atc-flags.evaluate.get', 'atc-flags.snapshot.get'], reason: 'Duplicates of evaluate.post / SDK bootstrap payloads; no extra value for an agent.' },
    ],
  },
  'atc-geo': {
    tools: ['atc-geo.ip.lookup', 'atc-geo.ip.lookupBatch', 'atc-geo.phone.normalize', 'atc-geo.phone.normalizeBatch', 'atc-geo.distance.compute', 'atc-geo.countries.list', 'atc-geo.countries.get', 'atc-geo.currencies.list', 'atc-geo.timezones.list', 'atc-geo.collections.list', 'atc-geo.collections.get', 'atc-geo.places.list', 'atc-geo.places.get', 'atc-geo.places.nearby', 'atc-geo.stats.get', 'atc-geo.database.getInfo', 'atc-geo.ip.lookupCidr', 'atc-geo.places.reverse', 'atc-geo.places.search', 'atc-geo.timezone.locate', 'atc-geo.collections.create', 'atc-geo.collections.patch', 'atc-geo.places.upsert'],
    excluded: [
      { ops: ['atc-geo.collections.delete', 'atc-geo.collections.clear', 'atc-geo.places.delete'], reason: 'Delete and clear are irreversible.' },
      { ops: ['atc-geo.database.reload'], reason: 'Operator action that swaps the live IP database.' },
    ],
  },
  'atc-media': {
    tools: ['atc-media.files.list', 'atc-media.files.get', 'atc-media.files.signUrls'],
    excluded: [
      { ops: ['atc-media.quarantine.list', 'atc-media.outbox.listDead'], reason: 'Admin-only routes, and the atc-mcp key is not an admin key in atc-media (ADMIN_KEYS names the console and notify only); the console shows both.' },
      { ops: ['atc-media.outbox.requeueDead'], reason: 'Delivers dead file events again to their subscribers; a repeat of delivery is not undoable, like the webhook-out redeliver.' },
      { ops: ['atc-media.quarantine.delete'], reason: 'Deletes the only copy of a rejected upload; irreversible.' },
      { ops: ['atc-media.files.delete', 'atc-media.files.restore'], reason: 'Delete is irreversible (with permanent=true it removes the bytes at once); restore is its operator counterpart.' },
      { ops: ['atc-media.files.patch'], reason: 'Can switch a private file to public, which exposes it.' },
      { ops: ['atc-media.files.assign'], reason: 'Admin-only: hands a file to another end user or key, which changes who can read it.' },
      { ops: ['atc-media.files.upload', 'atc-media.files.uploadTicketed', 'atc-media.tickets.create'], reason: 'Binary uploads do not fit MCP tool calls.' },
      { ops: ['atc-media.uploads.chunk', 'atc-media.uploads.complete', 'atc-media.uploads.abort', 'atc-media.uploads.status'], reason: 'Ticket-credential endpoints for upload clients (binary chunks, no API key), not an API for agents; abort deletes the received bytes.' },
    ],
  },
  'atc-notify': {
    tools: ['atc-notify.messages.list', 'atc-notify.messages.create', 'atc-notify.messages.get', 'atc-notify.templates.list', 'atc-notify.templates.get', 'atc-notify.suppressions.list', 'atc-notify.suppressions.get', 'atc-notify.outbox.listDead'],
    excluded: [
      { ops: ['atc-notify.messages.retry', 'atc-notify.messages.retryMany'], reason: 'Sends an e-mail again to a real recipient; the bulk form to up to 500 of them.' },
      { ops: ['atc-notify.outbox.requeueDead'], reason: 'Delivers dead delivery events again to their subscribers; a repeat of delivery is not undoable.' },
      { ops: ['atc-notify.messages.cancel'], reason: 'Stops a message for good; a cancelled message cannot be re-queued.' },
      { ops: ['atc-notify.templates.create', 'atc-notify.templates.update', 'atc-notify.templates.delete'], reason: 'An operator template overrides the built-in one of the same name (password reset, e-mail verification, MFA included) for every recipient at once: wording and links in security mail are an operator decision in the console; delete removes every version and fails the messages still queued with it.' },
      { ops: ['atc-notify.suppressions.create', 'atc-notify.suppressions.delete', 'atc-notify.suppressions.report'], reason: 'Who may get mail is an operator decision; removing a suppression can mail someone who complained.' },
      { ops: ['atc-notify.hooks.bounces', 'atc-notify.unsubscribe.page', 'atc-notify.unsubscribe.confirm'], reason: 'Provider and recipient endpoints, not an API for agents.' },
    ],
  },
  'atc-payments': {
    tools: ['atc-payments.payments.list', 'atc-payments.payments.get', 'atc-payments.ledger.list', 'atc-payments.events.list', 'atc-payments.stats.get', 'atc-payments.payments.create', 'atc-payments.payments.sync', 'atc-payments.disputes.list', 'atc-payments.disputes.get', 'atc-payments.outbox.listDead'],
    excluded: [
      { ops: ['atc-payments.disputes.evidence', 'atc-payments.disputes.accept'], reason: 'Evidence goes to the card issuer and accepting concedes the money; both are final.' },
      { ops: ['atc-payments.refunds.create', 'atc-payments.payments.cancel', 'atc-payments.payments.capture'], reason: 'Moves, stops or takes real money; irreversible. payments.create is exposed without customerId, paymentMethodId and capture (overrides.mjs) for the same reason.' },
      { ops: ['atc-payments.customers.create', 'atc-payments.setupIntents.create', 'atc-payments.paymentMethods.detach'], reason: 'Saved payment methods belong to a checkout flow with a browser step; detaching removes a card a customer saved.' },
      { ops: ['atc-payments.payments.anonymize', 'atc-payments.customers.anonymize'], reason: 'Erases customer data here and at Stripe; irreversible.' },
      { ops: ['atc-payments.outbox.requeueDead'], reason: 'Delivers dead payment events again to their subscribers; a repeat of delivery is not undoable.' },
      { ops: ['atc-payments.reconciliation.run'], reason: 'Reads Stripe once per payment and can repair (write); a deliberate operator action.' },
      { ops: ['atc-payments.webhooks.stripe'], reason: 'Stripe-only endpoint authenticated by its signature.' },
    ],
  },
  'atc-queue': {
    tools: ['atc-queue.queues.list', 'atc-queue.queues.get', 'atc-queue.messages.list', 'atc-queue.messages.get', 'atc-queue.stats.get', 'atc-queue.queues.upsert', 'atc-queue.messages.enqueue', 'atc-queue.messages.enqueueBatch'],
    excluded: [
      { ops: ['atc-queue.queues.delete', 'atc-queue.queues.purge', 'atc-queue.messages.delete'], reason: 'Deletes messages irreversibly.' },
      { ops: ['atc-queue.messages.pull', 'atc-queue.messages.ack', 'atc-queue.messages.nack', 'atc-queue.messages.ackMany', 'atc-queue.messages.nackMany', 'atc-queue.messages.extend'], reason: 'Worker data plane: leasing and acking another consumer\'s work.' },
      { ops: ['atc-queue.queues.redrive'], reason: 'Dead-letter handling is an operator decision in the console.' },
    ],
  },
  'atc-ratelimit': {
    tools: ['atc-ratelimit.policies.list', 'atc-ratelimit.policies.get', 'atc-ratelimit.policies.getStats', 'atc-ratelimit.policies.getTop', 'atc-ratelimit.overrides.list', 'atc-ratelimit.blocks.list', 'atc-ratelimit.subjects.getUsage', 'atc-ratelimit.stats.get', 'atc-ratelimit.check', 'atc-ratelimit.policies.create', 'atc-ratelimit.policies.patch'],
    excluded: [
      { ops: ['atc-ratelimit.policies.delete', 'atc-ratelimit.overrides.delete', 'atc-ratelimit.subjects.resetUsage'], reason: 'Irreversible; reset wipes counters.' },
      { ops: ['atc-ratelimit.overrides.set'], reason: 'Undoing an override needs a delete.' },
      { ops: ['atc-ratelimit.subjects.resetMany'], reason: 'Wipes the counters of every subject it matches (all of them with all:true, which needs admin); irreversible.' },
      { ops: ['atc-ratelimit.blocks.set'], reason: 'A block refuses a subject outright and undoing it needs a delete, like an override.' },
      { ops: ['atc-ratelimit.blocks.delete'], reason: 'Lifting a block lets a refused subject back in; irreversible and a security decision for an operator.' },
      { ops: ['atc-ratelimit.checkBatch', 'atc-ratelimit.release'], reason: 'Consume or return real quota (check is exposed as a peek only).' },
    ],
  },
  'atc-render': {
    tools: ['atc-render.templates.list', 'atc-render.templates.get', 'atc-render.versions.get', 'atc-render.stats.get', 'atc-render.templates.create', 'atc-render.templates.update', 'atc-render.versions.create', 'atc-render.render.create', 'atc-render.fonts.list', 'atc-render.jobs.list', 'atc-render.jobs.get', 'atc-render.jobs.create', 'atc-render.jobs.url'],
    excluded: [
      { ops: ['atc-render.jobs.pdf'], reason: 'Returns the PDF bytes; jobs.get reports the outcome.' },
      { ops: ['atc-render.jobs.cancel'], reason: 'Irreversible, like the scheduler and export cancels.' },
      { ops: ['atc-render.templates.delete'], reason: 'Irreversible.' },
      { ops: ['atc-render.templates.preview'], reason: 'Renders arbitrary data through a template and returns the PDF bytes, like render.preview; the console does it and render.create stores the document instead.' },
      { ops: ['atc-render.render.preview'], reason: 'Returns the PDF bytes; render.create stores the document and returns a reference instead.' },
    ],
  },
  'atc-scheduler': {
    tools: ['atc-scheduler.jobs.list', 'atc-scheduler.jobs.get', 'atc-scheduler.jobs.listRuns', 'atc-scheduler.runs.list', 'atc-scheduler.runs.get', 'atc-scheduler.schedule.preview', 'atc-scheduler.stats.get', 'atc-scheduler.timezones.list', 'atc-scheduler.targetKeys.list', 'atc-scheduler.pause.get', 'atc-scheduler.jobs.create', 'atc-scheduler.jobs.patch'],
    excluded: [
      { ops: ['atc-scheduler.jobs.delete', 'atc-scheduler.runs.cancel'], reason: 'Irreversible (a cancel now also aborts a call in flight).' },
      { ops: ['atc-scheduler.pause.set', 'atc-scheduler.pause.clear'], reason: 'Pauses or resumes every job of the platform at once.' },
      { ops: ['atc-scheduler.jobs.run'], reason: 'Fires the job\'s HTTP call at once, outside its schedule.' },
    ],
  },
  'atc-search': {
    tools: ['atc-search.indexes.list', 'atc-search.indexes.get', 'atc-search.query.get', 'atc-search.query.post', 'atc-search.suggest', 'atc-search.documents.get', 'atc-search.documents.browse', 'atc-search.stats.get', 'atc-search.indexes.create', 'atc-search.indexes.patch', 'atc-search.documents.upsert', 'atc-search.indexes.synonyms', 'atc-search.indexes.stopwords'],
    excluded: [
      { ops: ['atc-search.indexes.delete', 'atc-search.indexes.clear', 'atc-search.documents.delete'], reason: 'Irreversible.' },
      { ops: ['atc-search.indexes.integrity'], reason: 'Admin-only route and the atc-mcp key in atc-search is readwrite; the console runs it.' },
      { ops: ['atc-search.indexes.optimize'], reason: 'Admin-only and blocks writes to every index (one FTS table) while it runs; the console or the nightly option does it.' },
      { ops: ['atc-search.contentSync.run'], reason: 'Replaces every document of a mirror index; the content events keep it current.' },
      { ops: ['atc-search.hooks.webhookOut'], reason: 'Signed delivery endpoint for atc-webhook-out.' },
    ],
  },
  'atc-shortlink': {
    tools: ['atc-shortlink.links.list', 'atc-shortlink.links.get', 'atc-shortlink.links.getStats', 'atc-shortlink.stats.get', 'atc-shortlink.links.create', 'atc-shortlink.links.patch'],
    excluded: [
      { ops: ['atc-shortlink.links.delete'], reason: 'Irreversible.' },
      { ops: ['atc-shortlink.links.getQr', 'atc-shortlink.qr.getForText', 'atc-shortlink.qr.getPublic'], reason: 'Binary images.' },
      { ops: ['atc-shortlink.redirect.follow', 'atc-shortlink.redirect.head', 'atc-shortlink.redirect.unlock', 'atc-shortlink.robots.get'], reason: 'Public browser endpoints (redirect, password form, robots); follow counts clicks and unlock takes a link password.' },
      { ops: ['atc-shortlink.links.batch'], reason: 'Each item takes the full create shape, including the fields links.create hides (password, domain, webhookUrl), and omit works on top-level inputs only; bulk creation stays a console job.' },
      { ops: ['atc-shortlink.links.exportClicks'], reason: 'Bulk click download with visitor data; read links.getStats instead, like the audit and translation exports.' },
    ],
  },
  'atc-status': {
    tools: ['atc-status.monitors.list', 'atc-status.monitors.get', 'atc-status.monitors.checks', 'atc-status.incidents.list', 'atc-status.incidents.get', 'atc-status.stats.get', 'atc-status.page.summary', 'atc-status.alerts.list', 'atc-status.alerts.ack', 'atc-status.monitors.upsert', 'atc-status.maintenance.list', 'atc-status.maintenance.create'],
    excluded: [
      { ops: ['atc-status.page.subscribe', 'atc-status.page.subscribeConfirmPage', 'atc-status.page.subscribeConfirm', 'atc-status.page.unsubscribePage', 'atc-status.page.unsubscribe'], reason: 'Public pages for people subscribing by e-mail; the tokens in the links are the credential.' },
      { ops: ['atc-status.subscribers.list'], reason: 'Lists subscriber e-mail addresses (personal data).' },
      { ops: ['atc-status.maintenance.delete', 'atc-status.subscribers.delete'], reason: 'Irreversible.' },
      { ops: ['atc-status.incidents.addUpdate', 'atc-status.incidents.setPostmortem'], reason: 'Publishes text on the public status page and mails subscribers; a human writes it.' },
      { ops: ['atc-status.maintenance.update'], reason: 'Edits a window that may belong to a recurring series (changes every later occurrence); the console does it.' },
      { ops: ['atc-status.page.preferences', 'atc-status.page.preferencesPage'], reason: 'Public subscriber pages (HTML form and its JSON POST) under /status/preferences/:token; the link token the subscriber holds is the credential and the data is personal.' },
      { ops: ['atc-status.page.feed', 'atc-status.page.feedStatus'], reason: 'Public RSS pages; page.summary has the same data.' },
      { ops: ['atc-status.hooks.webhook-out'], reason: 'Signed machine endpoint for atc-webhook-out deliveries.' },
      { ops: ['atc-status.ping.post', 'atc-status.ping.get'], reason: 'Heartbeat from a monitored job; the path token is the credential.' },
      { ops: ['atc-status.monitors.delete'], reason: 'Irreversible (checks and incidents go with it).' },
      { ops: ['atc-status.monitors.check'], reason: 'Can open an incident and send alert e-mails.' },
      { ops: ['atc-status.page.get'], reason: 'HTML; page.summary has the same data.' },
    ],
  },
  'atc-webhook-out': {
    tools: ['atc-webhook-out.subscriptions.list', 'atc-webhook-out.subscriptions.get', 'atc-webhook-out.subscriptions.listDeliveries', 'atc-webhook-out.events.list', 'atc-webhook-out.events.get', 'atc-webhook-out.eventTypes.list', 'atc-webhook-out.deliveries.list', 'atc-webhook-out.deliveries.get', 'atc-webhook-out.stats.get', 'atc-webhook-out.subscriptions.create', 'atc-webhook-out.subscriptions.patch', 'atc-webhook-out.events.publish'],
    excluded: [
      { ops: ['atc-webhook-out.subscriptions.delete', 'atc-webhook-out.deliveries.cancel'], reason: 'Irreversible.' },
      { ops: ['atc-webhook-out.subscriptions.rotate'], reason: 'Signing-secret change: breaks receivers until they update.' },
      { ops: ['atc-webhook-out.subscriptions.test', 'atc-webhook-out.subscriptions.replay', 'atc-webhook-out.subscriptions.redeliver', 'atc-webhook-out.deliveries.redeliver'], reason: 'Re-sends deliveries to external receivers.' },
    ],
  },
};
