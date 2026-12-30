# Host bootstrap

What a fresh Linux host needs before `stack install:all` or `stack setup` + `stack up`, and what
keeps a running stack healthy afterwards. Everything here is standard operating-system work the
stack deliberately does not do for you: it never edits system services, log rotation, firewalls or
web-server configuration. Commands assume a Debian or Ubuntu host with systemd; adjust paths for
other distributions.

## 1. Users, Node and PM2

- Run the stack as an unprivileged user that owns the workspace (`/srv/atc-web` below), never as
  root. Services bind ports above 1024 and need no capabilities.
- Node 22.17 or newer (`node --version`); `stack doctor` checks it against the stack's `engines`.
- PM2 for that user: `npm i -g pm2` (or a user-local prefix). `up`, `down`, `restore` and `upgrade`
  need it; `dev` does not.

## 2. Workspace

```bash
sudo mkdir -p /srv/atc-web && sudo chown atc:atc /srv/atc-web
cd /srv/atc-web && git clone https://github.com/alitalipcalikoglu/atc-stack.git && cd atc-stack && npm ci
node bin/stack.js install:all --host 127.0.0.1 --admin-password '<strong password>'
```

Keep `--host 127.0.0.1` (the default): every service listens on loopback and only the reverse proxy
in section 4 is reachable from outside. `--public` is for a stack whose services sit on several
hosts or must be reached on a private network address; it also switches the console to secure
cookies and the scheduler and webhook-out to the strict outbound defaults.

## 3. PM2 survives a reboot

```bash
pm2 startup            # prints one sudo command that installs the systemd unit for this user; run it
node bin/stack.js up   # starts every service and runs "pm2 save" for you
pm2 save               # again after any manual pm2 change, so the saved list matches
```

`stack up` saves the process list after every start, and `stack down` after every delete, so the
unit restores exactly the apps that were running. Check with `pm2 ls` after a reboot and
`node bin/stack.js status`.

Each service's `ecosystem.config.cjs` carries `wait_ready: true`, `listen_timeout` and a
`kill_timeout` derived from the service's longest in-flight operation (documented in a comment there
and in the service README). Do not lower `kill_timeout`: a shutdown that is cut short loses the audit
events the service is still draining and leaves deliveries to be retried.

## 4. Reverse proxy and TLS

When you edit the gateway's `routes.json`: keep the anonymous atc-auth routes to `/api/auth/v1/auth/`
and the exact `/api/auth/v1/users` (anything wider opens user management). Do not add `retry` to an upload route. A retryable request
(`Idempotency-Key`) has its body read into memory before the first attempt, up to the route's
`bodyLimit` (25 MiB on the media route), for every request in flight. A `policy` with `subject: "key"`
loads only on a route with `auth: "user"`.

Only three things face the internet: the gateway (3000), the console (3004) and, when files are
served directly, media (3003). Terminate TLS at the proxy and set `TRUST_PROXY_HOPS=1` in
`atc-gateway/.env` and `atc-console/.env` (the number of proxies in front; 2 with a CDN before the
proxy), then run `npm run setup`. Client addresses and `https` are then read from the proxy headers,
so those ports must be reachable through the proxies only.

The services behind the gateway get its number plus one only where they listen on loopback (or, under
compose, publish no port). On a `--public` install they listen on the network, get 0 and see the
gateway's address as the client; `setup`, `up` and `doctor` name them. For each one, either close its
port to everything but the gateway and your proxies and write `TRUST_PROXY_HOPS=<gateway's + 1>` in its
`.env`, or accept it by deleting the `# set by atc-stack` line there (see "Proxies and
`TRUST_PROXY_HOPS`" in the [README](../README.md)).

A virtual host that serves media directly has one proxy fewer than the gateway path. Where media
trusts that longer chain, the virtual host must replace `X-Forwarded-For` instead of appending to it
(Caddy does; in nginx use `proxy_set_header X-Forwarded-For $remote_addr;` there). With an appending
proxy a client could choose the address media sees; with a replacing one those requests are
attributed to the proxy.

Caddy (automatic certificates):

```
api.example.com {
    reverse_proxy 127.0.0.1:3000
}
console.example.com {
    reverse_proxy 127.0.0.1:3004
}
media.example.com {
    reverse_proxy 127.0.0.1:3003
}
```

nginx (certificates from certbot or your CA):

```
server {
    listen 443 ssl http2;
    server_name api.example.com;
    ssl_certificate     /etc/letsencrypt/live/api.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/api.example.com/privkey.pem;
    client_max_body_size 26m;            # the media route accepts 25 MiB uploads
    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 130s;           # above the gateway's longest route timeout (120 s, media)
    }
}
```

After the proxy is up, set the public URLs the services print into links and mails and re-run
`setup` (it keeps everything else): `PUBLIC_BASE_URL` in `atc-media/.env` and `atc-shortlink/.env`,
`STATUS_PUBLIC_URL` in `atc-status/.env` (the gateway origin; the page is served under `/status`),
`JWT_ISSUER` in `atc-auth/.env`, and the gateway's `routes.json` `jwt.issuer`. With TLS between
hosts, change the `*_URL` values to `https` and drop `ALLOW_INSECURE_URLS` from the `.env` files.

## 5. Firewall

Allow 22 (or your SSH port), 80 and 443 only. The service ports 3000-3019 stay on loopback, so no
rule is needed for them; if a service must be reached from another host, allow its port for that
host alone. Example with ufw:

```bash
sudo ufw default deny incoming && sudo ufw allow 22/tcp && sudo ufw allow 80,443/tcp && sudo ufw enable
```

## 6. Logs

Services write JSON lines to stdout; PM2 collects them under `~/.pm2/logs/<id>-out.log` and
`<id>-error.log`. Rotate them or the disk fills:

```bash
pm2 install pm2-logrotate
pm2 set pm2-logrotate:max_size 50M
pm2 set pm2-logrotate:retain 14
pm2 set pm2-logrotate:compress true
```

Alternatively ship them with your log agent from the same directory; the field vocabulary is in
[OBSERVABILITY.md](OBSERVABILITY.md).

## 7. Backups

One cron line; `backup` is safe against a live stack and prunes only the snapshots it named itself:

```
0 3 * * * cd /srv/atc-web/atc-stack && node bin/stack.js backup --keep 14 >> /var/log/atc-stack-backup.log 2>&1
```

Copy `backups/` off the host (the snapshot contains the JWT and audit signing keys; treat it as a
secret). Rehearse `stack restore` on a scratch copy now and then; [BACKUP.md](BACKUP.md) explains
what a snapshot holds and how a restore is validated and rolled back.

## 8. Routine operation

| Task | Command |
|---|---|
| Health of every service | `node bin/stack.js status` (exit 1 when one is down) |
| Host and workspace checks | `node bin/stack.js doctor` |
| Who may call what, key expiry | `node bin/stack.js keys` |
| Rotate a leaked key | `node bin/stack.js keys rotate <issuer> <holder>` then `up` |
| Move to the next release | `node bin/stack.js upgrade --dry-run`, then `upgrade` ([UPGRADE.md](UPGRADE.md)) |
| Dependency audit | `node bin/stack.js deps:check` |

Keep the host clock synchronized (`timedatectl` or chrony): signed service-to-service requests and
API-key expiry dates are checked against it.
