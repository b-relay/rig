# Rig Guide

This guide describes how to set up and use Rig. Domain terms are defined in
[CONTEXT.md](../CONTEXT.md) and the architecture in [DESIGN.md](../DESIGN.md).
Every command and flag is listed in the [command reference](commands.md).
Three complete example configs live in [examples](examples).

## Setup

Install a release, as the [README](../README.md#install) shows: its `install`
script puts `rig` and `rigd` in `<RIG_ROOT>/bin` and the dashboard in
`<RIG_ROOT>/dashboard/<release>`, runs `rigd install`, and prints the line that
adds `<RIG_ROOT>/bin` to `PATH` when it is missing. The licenses of the
third-party packages a release bundles are in that dashboard directory, as
`THIRD_PARTY_NOTICES`. `rigd upgrade` installs a newer release later. An
installed release is production; Rig itself is
developed as a Rig Project's working Target, whose Tools are `rig-dev` and
`rigd-dev` (see the README's Development), never by replacing the installed
`rig` and `rigd`.

Source development and tests must set an isolated `RIG_ROOT`; do not install
into the real Host to try a change (the README's Development section runs a
source `rigd`, CLI and dashboard in one such root). `RIG_ROOT` must be an absolute path: an empty value means the default
`~/.rig`, and a relative value makes `rig` and `rigd` exit
with a usage error before they create or read anything, rather than rooting
Rig in the current working directory. Rig's Caddy needs a root whose path has
only letters, digits and `. _ @ + / -`: with the `proxy` section on, `rigd
install` refuses any other (`PROXY_PATH`) before anything starts. Every command writes under the root (at
least its diagnostic log), so a root that is a file, or a directory the user
cannot write, is named by path before anything runs (`The Rig root /x is not
writable.` with a `chmod u+rwx` hint) instead of surfacing as a generic
failure whose hint points at a log that could not be written either. A root
that does not exist yet is fine as long as its nearest existing ancestor is a
writable directory.

The Rig root is the user's alone. `rigd install` and `rigd` as it starts check
the root and each directory it keeps there (`auth`, `daemon`, `runtime`,
`capture`, `process-leases`, `logs`, `env`, `bin`, `caddy` and the rest) before
writing anything: each must be a real directory, not a symbolic link, owned by
the user, that no other user can write. One that fails is refused by path as
`RIG_ROOT_UNSAFE`, with the fix in the hint (`chmod 700 <path>` once you have
checked nothing in it was changed, `sudo chown -R <you> <path>`, or replacing a
link with a real directory). A directory an earlier Rig left readable by
others (`drwxr-xr-x`) is made `0700`; Rig makes every directory it creates
`0700` and its records and logs `0600`, whatever the umask. Rig never writes
through a link under its root: a record is written to a new file beside it and
renamed into place, so a link planted at its path is replaced and whatever it
led to is left alone, and a log is appended only when it is not a link. Two
kinds of files there follow their own rules: a Service's data (its database
files and data directories) is the application's, and the route file another
Caddy imports is written through its link on purpose, at the real path Rig
read. Monitor's SQLite database and its sidecar files are checked the same
way before SQLite opens them, and the release install script checks the root,
`bin` and `dashboard` before it stages anything. The root itself may be a
link, for example to another volume. These checks are made by path: they keep
another user, and links or directories planted at rest, from steering Rig's
writes, but like the route file's pinning ([ADR
0014](adr/0014-rig-owned-caddy.md)) they are not a boundary against a process
running as you that swaps a checked directory while Rig works, since that
process can edit Rig's files directly anyway. The
capture wrapper (`rigd capture`) runs only a request that is a regular file the
user owns and no one else can write, in a capture directory that is the user's
alone.

Every command answers `--help` and `-h`, and `rig help <command>` (for
example `rig help deploy` or `rig deploy help`) prints
that command's usage; `rig help nonsense` fails with `Unknown command 'nonsense'.` and exit
1 instead of printing nothing. A usage error names the command it belongs to
in its hint (`rig up --bogus` says `Run rig up --help.`), and an empty value
for an option or argument that takes one (`--path ""`, `--project ""`,
`--deployment ""`, `rig repoint ""`, `rig deploy preview ""`) is refused as
empty rather than silently treated as the default. A Preview that was never
deployed is reported by the Branch or name that was typed (`Preview
'feature/x' has no recorded deployment.`), never by its internal hashed slug.

Install the daemon:

```bash
rigd install
rigd status
```

A release installs the dashboard beside `rigd`, in
`<RIG_ROOT>/dashboard/<release>`, off `PATH`. `rigd` starts it with the Bun
inside its own executable, serves it on `http://127.0.0.1:4280` (Host config's
`dashboard.port`), starts it again after a back-off of up to a minute when it
exits, and stops it when `rigd` stops. Its output is in
`<RIG_ROOT>/logs/dashboard/dashboard.log`, rotated like a Target log, and a
dashboard that keeps exiting is a `rig doctor` finding. `rigd status` names
where it is served (`Dashboard  http://127.0.0.1:4280`); a `rigd` run from
source, or with `dashboard: false`, serves none. When another program holds the
port, or the dashboard runs but is not found listening on `127.0.0.1:<port>`,
`rig doctor`, `rigd status` (a warning) and the dashboard's log say so.

Every browser, on this Mac too, signs in with the dashboard's access key, which
it creates on its first start in `<RIG_ROOT>/auth/dashboard.key`
(`~/.rig/auth/dashboard.key` by default). Read it with
`cat ~/.rig/auth/dashboard.key`. At `http://127.0.0.1:4280` the browser itself
asks for it: enter any user name, such as `rig`, and the key as the password;
the browser keeps it for that address and port alone until it quits. Under a
published hostname (below) the sign-in page takes it once and the browser stays
signed in until the key file is replaced. Being on this Mac grants nothing by
itself, so another account or app on it that cannot read the key gets only the
sign-in challenge.

To reach the dashboard from elsewhere, name a hostname for it; Rig's own Caddy
(a `proxy` section) publishes it there with a certificate like a Target's:

```yaml
# <RIG_ROOT>/config.yaml
dashboard:
  domain: rig.example.com
  trusted_clients: [100.64.0.0/10] # only your tailnet may reach it, and signs in
```

It is served like a `proxy.routes` entry, to the port of the dashboard `rigd`
runs, and only while `rigd` has found its own dashboard listening on
`127.0.0.1:<port>`. Before that, while it restarts, and once it has stopped,
Caddy answers the hostname with Rig's not-running reply, so a program that takes
the port never receives its requests. When `rigd` stops, Caddy confirms it
withholds the hostname before the dashboard is stopped. When Caddy cannot
confirm that within 15 s, `rigd` does not stop: it keeps serving, with its
dashboard, `rigd status` says why, and `rigd install`, `rigd upgrade` and
`rigd uninstall` fail with that reason (`DAEMON_STOP`) instead of stopping it;
run them again once `rig doctor` shows Caddy answering. A `rigd` whose
dashboard was stopped for a stop that then did not happen serves no dashboard;
`rigd status` says so, and `rigd install` starts it again. After `rigd` crashes or is killed, its next start restarts Rig's Caddy before
it trusts what Caddy serves, so every route is down for a moment then. A
restart of Caddy that `rigd`'s stop cut short is made again by the next
`rigd`, even when it left Caddy stopped; a Caddy you stopped yourself stays
stopped. A
dashboard an earlier `rigd` left running (one that was killed) is
stopped once Caddy is confirmed to withhold its hostname; after an upgrade from
a Rig that did not record which route was the dashboard's, that waits until
Caddy accepts Host config (`rig proxy reload`). A Target or
`proxy.routes` naming the same hostname is refused (`rigd install` refuses a
domain a Target already serves before it restarts anything). The route follows
the dashboard `rigd` started with, so an edit to the domain, port or trusted
clients applies when
`rigd install` restarts `rigd`, once Caddy accepts it (`rig proxy reload` leaves the route as it was);
until then `rig doctor`'s `dashboard` check names the difference. With Caddy's
HTTPS port other than 443 (`proxy.ports.https`), the dashboard is addressed as
`https://rig.example.com:<port>`; while it is published, `rig proxy reload`
refuses to move that port (`PROXY_CONFIG`), since the running dashboard admits
only the address it started with, and `rigd install` moves both. Every browser
there signs in with the access key. With `trusted_clients` empty (the default),
any address that reaches the hostname may sign in; with it listed, only this Mac
and those addresses may, and any other address is refused outright, key or not.
List single device addresses rather than a whole range to narrow who may even
try. When the hostname resolves to this Mac's Tailscale or LAN address, a
browser on this Mac arrives from that address too, so list it. `rigd status` then reads
`Dashboard  https://rig.example.com via http://127.0.0.1:4280, trusting 100.64.0.0/10`,
and `rigd install` restarts `rigd` when the domain, the trusted clients or the
port change.

`rigd status` exits 0 only when the daemon is reachable; otherwise it exits 1
and its last line says what to do (`rigd is not installed. Run rigd install.`,
`rigd is installed but not running. Run rigd install to start it.`, or, for a
running daemon that does not answer, `Run rig doctor, or rigd uninstall and
then rigd install.`). `rigd capture <request-file>` is the capture wrapper
`rigd` runs for each Service; it is listed in `rigd --help` and answers
`--help`, but people never run it themselves.

`rigd install` owns daemon setup and creates the local control-plane auth token.
It issues a fresh token whenever it starts a daemon, so a credential left
behind by a crashed daemon does not outlive it; a current daemon that is
already reachable is left as it is and keeps its token.
A credential file that exists but is empty or unreadable is a `DAEMON_TOKEN`
error naming `<RIG_ROOT>/auth/control-plane.token` and the cause, never "not
installed": `rigd status` reports it as a warning with the daemon unreachable,
`rigd install` refuses to replace a daemon it cannot verify (stop it with
`rigd uninstall`, or restore the file), and with
no daemon running `rigd install` simply reissues the credential.
Normal `rig` commands do not install or manually start `rigd`; if the daemon is
missing or unreachable, they report the problem and point to `rigd status` or
`rigd install`. Before sending the token anywhere, `rig`, the dashboard (which
discovers rigd the same way) and `rigd status` check that the process recorded
in the daemon's address file still exists and is the same process: the daemon
records its start time beside its pid, so a pid that was reused by an unrelated process after a crash or
reboot counts as exited. A record left by a daemon that died is reported as
stale and its port is never contacted, so another local process that later
binds that port does not receive the credential. `rigd install` reclaims such
a record; `rigd uninstall` signals only a process proven to be the recorded
daemon. A daemon that is reachable but has no installation record (deleted by
hand, or started manually) is adopted by `rigd install`, which writes the
record, and `rigd uninstall` can still stop it: it removes the launchd job if
one exists and then signals the recorded pid. Every rigd since 1.0.0 records
its start time; a record that carries none cannot verify a live pid, so `rig`
and the dashboard treat it as stale and never contact its port, `rigd status`
warns, and `rigd install`, `rigd uninstall` and a starting daemon refuse,
naming the files under `<RIG_ROOT>/daemon` to remove once you have confirmed no rigd is running.

Both records are written whole (through a sibling temp file and rename), so a
crash never leaves a torn record. A lease that still cannot be read is
reclaimed at the next start unless the address record names a live process, in
which case startup refuses and names both files. A daemon releases only records
that still name its own instance on shutdown; a record corrupted or replaced
while it ran is left alone and never turns a clean stop into a failure.

Daemon startup takes a lock, `<RIG_ROOT>/daemon/acquiring.lock`, while it
checks the lease and writes its own. Rig's locks (this one, `rig.yaml.lock`, the
activity journal's and the installation lock) are flock(2) locks on the open
file: one process holds each at a time, and a process that dies releases it, so
there is nothing stale to reclaim, however the last holder ended. The file
records the holder's pid and start time for whoever is refused, and a holder
removes the file only while it is still its own. A startup that finds the lock
held by a live startup is refused as `DAEMON_START_LOCK` with the lock path and
pid in the hint. When any start
fails, the daemon writes `<RIG_ROOT>/daemon/startup-failure.json` before it
exits, and `rigd install` reports that failure's message and hint as
`DAEMON_START` as soon as it appears, instead of waiting out its timeout;
the failed installation is removed so `rigd status` reports it not installed.
When the daemon records nothing within five seconds, the `DAEMON_START` hint
names `startup.log` to inspect.

Stopping, restarting, or upgrading `rigd` is not a Target stop. Managed
processes keep serving while the daemon is down, and the next daemon adopts
them through their recorded process leases without starting them again.
A stop signal (SIGTERM, `launchctl bootout`) first stops the daemon accepting
new connections, then lets the commands already running finish and answer
their callers, and only then closes what is still open, such as a log follow.
A command sent after the stop began, or one still waiting behind another
operation on its Target, is refused as `DAEMON_DRAINING` or fails to connect.
The dashboard's Prepare uninstall refuses new work the same way, for as long as
nothing stops `rigd`. The `queue` read's `draining` says which applies
(`uninstall-prepared` or `stopping`), and Monitor shows it, with Cancel uninstall
for a prepared one; a shutdown cannot be cancelled. A preparation lives only in
the running `rigd`, so with no dashboard (`dashboard: false`) restarting it clears
one without finishing the uninstall: `kill <pid>`, with the pid the refusal's hint
names; wait for that process to exit, since `kill` returns at once and a `rigd
install` while the old daemon still answers changes nothing; then `rigd install`.
Services keep running throughout, as for any restart.
A stop signal never waits out a Service's `stop_timeout`, which may be an hour:
a command waiting for a Service to exit (the stop of a start that never
confirmed it started included) stops waiting and fails `STOP_DETACHED`,
and the Service keeps stopping on its own (its capture wrapper still enforces
the grace and the SIGKILL after it). A daemon killed while an
operation waits for a Service to exit leaves that Service stopping the same way.
For `rig down` and `rig restart` the Target was recorded as meant to be stopped
before its stop began, so the next daemon's startup pass stops it again (a
`restart` cut short this way leaves the Target stopped; run `rig up`). An
automatic or health restart cut short this way is no failed attempt: Activity
says nothing of it, and the next daemon decides from how the process ended. An
interrupted deploy, Preview destroy or a `down` that was resolving an
unfinished deploy is left for you to run again, and `rig status` says so.
`rig down` on an interrupted deploy stops both recorded Deployments and any
build still running, reports `stopped` when it ended a process, keeps one
Deployment (the previous one, unless the deploy had already committed), and
gives back the other's checkout (or holds it, like any checkout something still
runs in, until nothing does).
`rigd uninstall` is the exception: it refuses while any Target is running, and
names each one. Only Services and job runs count: a Tool stays installed whatever
state it is in, so an edited or missing one does not hold up an uninstall.
When the daemon is not reachable at all, `rigd uninstall` still removes the
launchd job and installation record and warns that Targets were left as they
are; the next `rigd install` adopts them.

The launchd job records the `PATH` entry that resolves to the running
executable (for example `~/.bun/bin/bun` rather than a versioned Cellar path),
so package upgrades do not strand it. The job restarts only after a crash, with
a ten second throttle, so a broken install does not spin. `rigd status` and
`rig doctor` name the recorded program when it no longer exists; run
`rigd install` again to record the current one. A failed `launchctl bootstrap`
reports launchctl's reason and leaves nothing installed. An installation
record (`<RIG_ROOT>/daemon/install.json`) that cannot be read or is not one
makes `rigd install` and `rigd uninstall` refuse with `DAEMON_INSTALL_STATE`;
`rigd status` warns and `rig doctor` fails `daemon-installation`, each naming
the file. Delete it, then run `rigd install`: with rigd still serving it
records that rigd again, and with none it installs one.

The daemon's loopback `/health` endpoint answers `HEAD` as well as `GET`, so
a probe that only wants the status line gets 200 without a body.
`rig --version` and `rigd --version` print the build stamp: the release number
plus the commit the executable was built from, such as `1.0.0+cb6077187ba5`
(`bun build --define process.env.RIG_BUILD_COMMIT=...` embeds what
`git describe --always --dirty` reports; a build from a tree with uncommitted
changes ends in `-dirty`, and a run from source or a build outside git reports
`1.0.0+dev`; two `-dirty` builds of one commit, or two `+dev` runs, are not
distinguishable from each other). Deploys build from a clean checkout of the
Commit, so their stamps are never `-dirty`. A serving daemon reports its stamp to
`rigd status`, which warns when it differs from the `rigd` you ran. Upgrading
is `rigd install`: when the serving daemon reports another stamp, or the
installation record names another stamp, command, or bun for source-file
Tools (see "Config"), the install stops that
daemon, starts the current one, and reports what it replaced; managed processes
keep serving under their leases and the new daemon adopts them. The comparison
is equality only, so a rollback to an older commit is swapped in the same way,
and a daemon from before stamps counts as different. A daemon of the same stamp,
command, and bun is reported `unchanged`.
When `rig` sends a command that the daemon does not accept, the error names
both versions and says to run `rigd install`, because `rig` only sends commands
its own grammar allows.

`rigd upgrade` installs the latest release of Rig, and `rigd upgrade 0.2.0`
the one named (an earlier one rolls back). It runs that release's own `install`
script, as a first install does, after checking the script against the
release's `SHA256SUMS`, over HTTPS only. The script checks the archive, puts
`rig`, `rigd` and the dashboard in place, and runs `rigd install`, which swaps the
serving daemon as above and ends with any Services under an old capture wrapper
(see [Old capture wrappers](#old-capture-wrappers)). The latest release is the one GitHub's latest-release
page names, and its script must name the same release. Like the install script,
it leaves alone a `rig` or `rigd` that a Rig Project's Target published.

Rolling back to 1.0.3 or earlier gives up the checkout a published source-file
Tool still runs from after `rig deploy --no-up`: those releases do not keep it,
so that Tool fails with `Module not found` until its Target's next `rig up`.

The release installed is the one the Rig root's own `rigd` reports, and it is
complete only with `rig` of that release, its dashboard as released, and `rigd`
installed and serving it. The install script writes the dashboard's file list,
`<RIG_ROOT>/dashboard/<release>/files.sha256` (the SHA-256 of each file of the
verified archive's dashboard), and the dashboard counts as released only while
every file it names is there with that digest; files the dashboard wrote while
serving do not count against it. `rigd upgrade` installs an incomplete release
again, as after an install that failed once `rigd` was replaced or a dashboard
that lost a file, and reports what it lacked. `rigd upgrade --check` only says
whether that release differs from the one installed, or is installed
incompletely.

One install, upgrade or uninstall changes a Rig root at a time. `rigd install`
and `rigd uninstall` hold the installation lock, `<RIG_ROOT>/daemon/install.lock`,
for their whole run. The release's `install` script takes it before it puts the
release in place, and hands it to the `rigd install` it runs on an open
descriptor (named by `RIG_INSTALL_LOCK_FD`), so that `rigd install` holds it to
its own end even if the script is killed first. A `rigd install` handed a
descriptor that is not open on that lock takes the lock itself. Another one
started meanwhile is refused at once: `rigd install` and `rigd uninstall` as
`DAEMON_INSTALL_LOCKED`, naming the lock and the pid holding it, and the script
before it changes anything. A dashboard of the release already in place is kept
only when it holds every file of the release as released; anything else there
is replaced by the release's.

### Rig's own Caddy

Rig can run the Host's Caddy itself ([ADR 0014](adr/0014-rig-owned-caddy.md)).
It terminates TLS with Let's Encrypt certificates from the ACME DNS-01
challenge, and routes every Rig hostname. Write a `proxy` section in Host
config, store the DNS provider's token, and run `rigd install`:

```yaml
# <RIG_ROOT>/config.yaml
proxy:
  caddy: /usr/local/bin/caddy # 2.10 or later, built with caddy-dns/cloudflare
  tls:
    email: you@example.com
```

```bash
pbpaste | rig proxy token # a Cloudflare API token with Zone:DNS:Edit and Zone:Zone:Read on your zone
rigd install
```

`rig proxy token` reads the token from a pipe, never the keyboard. It refuses
anything but one run of letters, digits, `_` and `-`, and stores it in
`<RIG_ROOT>/auth/acme-dns.token` with mode 600. Rig never prints the token, and
removes it from any Caddy output it keeps or shows.

`rigd install` copies the Caddy that `proxy.caddy` names into
`<RIG_ROOT>/caddy/bin` and checks it: its version, its DNS module, and that it
accepts the current configuration. It then starts that copy as its own job, a
LaunchAgent beside rigd, and with `RIG_ROOT` set a detached process. A rigd
restart or upgrade never stops it. Replacing the file `proxy.caddy` names
changes nothing until the next `rigd install`. A new copy that does not start
within 30 seconds is replaced by the previous one again (`PROXY_BINARY_START`).
`rigd install` also publishes the proxy section and the dashboard's domain
whenever the configuration Caddy serves was accepted with other ones, so after
an install whose publication failed (a new HTTPS port another program held, for
example), running it again finishes the change rather than reporting
`unchanged`. The dashboard always admits the domain and HTTPS port Caddy
accepted for it: as `rigd` starts, it first asks Caddy for Host config's, so
until Caddy takes them both stay on the address Caddy still serves; `rigd
status` and `rig doctor`'s `dashboard` check name the difference. The
dashboard starts only once `rigd` has confirmed what Caddy serves: after an
unclean stop whose Caddy restart fails, it waits, and `rigd status` says so,
until a later attempt succeeds.
A `proxy.routes` hostname a Target already serves is refused before `rigd` is
restarted. A new definition of the LaunchAgent is loaded only once launchd has
let the old job go. `rigd uninstall` stops the job and keeps the certificates
and your files; when stopping it fails, the installation record stays, and
running `rigd uninstall` again finishes it, as it also removes a Caddy job left
without any rigd installed.

Caddy listens on ports 80 and 443 on every interface. macOS allows a process
that is not root to bind ports below 1024 only that way. Ports from 1024 up
(`proxy.ports`) are served on 127.0.0.1 only, for trying a setup beside
another Caddy. Each hostname gets its certificate from the wildcard of its
parent, so `*.example.com` covers `app.example.com` and every Preview beside it,
such as `app-feat-x-1a2b3c4d.example.com`. A Preview therefore has TLS at once,
and no branch name appears in the public certificate logs. A name under such a
parent that no site serves has its connection closed. A name whose parent is a
public suffix, such as `example.co.uk` or `user.github.io`, gets a certificate
of its own, since no CA issues `*.co.uk`. Rig knows those suffixes from the
Public Suffix List in its build, so a suffix added since needs a newer Rig.

Every change is published as a new configuration generation under
`<RIG_ROOT>/caddy/generations`: Caddy validates it, Rig switches one link to
it, and Caddy reloads, or restarts when which CA issues which names changed, because a
reload keeps the issuer it already has. A change Caddy rejects switches nothing, and
the rejected generation is kept beside the others. When a restart stops Caddy and
its new process does not start, Rig switches back and starts Caddy again on the
previous generation; if that fails too, the error says so, and `rig doctor`
reports Caddy stopped. A Caddy that was stopped before a change stays stopped. If Caddy's admin socket does
not answer while its job may still be running, the change fails with
`PROXY_UNREACHABLE` rather than assume an old route stopped serving.
A record Rig keeps under `<RIG_ROOT>/caddy` (a generation's `generation.json`
or `adapted.json`, `settings-rejected.json`, `process.json` or
`bin/state.json`) that cannot be read or is not what Rig wrote is refused as
`PROXY_STATE_CORRUPT`, naming the file and its repair: delete it, then run the
`rig proxy reload` or `rigd install` the hint names. An answer from Caddy's admin socket
that is not a configuration is `PROXY_PROTOCOL`. In the current generation,
`rig doctor` reports a `generation.json` that is missing or damaged as
`proxy-settings` failing with `proxy-settings-unknown`, since nothing then says
which settings Caddy accepted, and an `adapted.json` that is missing or
damaged, which Caddy is started from, as `proxy-serving` failing with
`proxy-serving-unknown`, whether or not Caddy runs. `rig proxy reload` builds a
complete generation again.

Your own hostnames, outside any Rig Project, go under `proxy.routes` in Host
config, each sent to a service on this Mac:

```yaml
proxy:
  routes:
    grafana.example.com: 3000 # 127.0.0.1:3000
    files.example.com: localhost:8080 # or 127.0.0.1:<port>
```

Each hostname is lowercase, with no scheme, port, path or wildcard, and Rig
serves it with a certificate like its own and nothing but a reverse proxy to
the upstream. `rig proxy reload` applies an edit, and rigd applies the current
Host config when it starts. A hostname a Target serves is refused
(`ROUTE_CONFLICT`) and changes nothing that is served; a Target or Preview
asking for one of your hostnames is refused as `ROUTE_CONFLICT`. Rig reads no
Caddyfile of yours: `proxy/custom.caddy` and `proxy/custom-global.caddy` from
earlier builds are ignored, and doctor names one left on disk.

No config carries Caddy directives: every value Rig writes into Caddy's
configuration (paths, ports, `tls.ca`, the email, hostnames, upstreams) is
checked against its own pattern and quoted, so none can hold a placeholder,
an `{$ENV}` expansion or a directive. `tls.ca` is a named CA or a plain
`https://` URL. When Caddy cannot reach an upstream, the upstream does not
answer in time, or Rig has withheld the path, Caddy answers with Rig's own
plain-text page, `<status> - <host> is currently down`. A response your app
sends passes through unchanged, whatever its status: an app may answer 503 on
purpose.

Host config Rig refuses never takes a Project offline. `rig proxy reload` (and
rigd's start) applies Host config as it is now; when Rig refuses it, the
command says why, Caddy keeps the proxy settings it last accepted, and every
deploy and route change goes on with those. `rig proxy`, `rig doctor`
(`proxy-settings`) and the dashboard show the refused settings as pending, with
the reason. A Host config that no longer validates fails the reload with
`PROXY_CONFIG`, naming the fields at fault. A deploy also checks that its
route can be published before it stops the previous Deployment, and holds its
hostnames until the deploy is decided, so neither another deploy nor a
`rig proxy reload` can take them meanwhile.

Every hostname has exactly one owner, a Target or one `proxy.routes` entry.
Any publication that would give one two owners (a deploy, a rollback, a
recovery stop, a reload, rigd's start) is refused with `ROUTE_CONFLICT`,
naming both, before anything is written or stopped. A stopped Target keeps its
hostnames (they answer `503`), so `rig down` does not free one. To clear a
conflict, remove an owner: change the other Target's `domain` and apply it
(`rig restart working` for the working Target; for the stable Target or a
Preview, commit `rig.yaml` and deploy it), destroy the Preview with
`rig down preview <branch> --destroy` (which deletes its data), forget its
Project with `rig forget <name>` once every Target of it is stopped and every
Preview destroyed, or take the hostname out of `proxy.routes` and run
`rig proxy reload`. The hint names the owner and its commands, `--project`
included.

A route whose Target no longer exists (one a `rig forget` from before this was
fixed left behind, or one whose Target record was lost) owns nothing Rig can
reach, so Rig withdraws it: when rigd starts, before a deploy, `up` or
`restart` of a Target with a route publishes it, and on `rig proxy reload`
(first, so `proxy.routes` may take over its hostname in the same reload).
Only a route no recorded Target owns is withdrawn, and never two owners are
published. Until then `rig doctor` names it (`route-owners`) with its
hostnames, and a deploy that meets it is refused with `ROUTE_CONFLICT` saying
so. The other way round, a Target recorded running whose block is gone from the
route file, or serves fewer of its hostnames, fails its `<target>/hostnames`
check with `route-missing`: Caddy serves hostnames from that file, so they are
not served, or not after its next reload. `rig up` of that Target publishes the
block again without restarting its Services. A stopped Target is not judged.
With an external Caddy whose route file (`providers.caddy.caddyfile`) lies
outside `RIG_ROOT`, another Rig root may own the blocks there, so Rig
withdraws them only when you run `rig proxy reload`, which then does nothing
else.

Rig's own Caddy publishes only what Rig renders from the route file's blocks.
Text it did not write there, such as an external router's `extra_config`, is
never published, the next change rewrites the file without it, and
`rig doctor` names it (`proxy-route-file`).

`rig doctor` checks whether Caddy runs the current configuration (`proxy-serving`), the token (`proxy-token`), Rig's copy of Caddy
(`proxy-binary`), whether the job runs and answers (`proxy-process`), and
whether Host config's proxy section is what Caddy serves (`proxy-settings`),
and any custom Caddy file
left from an earlier build (`proxy-custom-file`). With a `proxy` section
it no longer needs `caddy` on `PATH`.

`rig proxy` shows the job, every hostname it serves with the Project and
Target behind it, or `proxy.routes` and its upstream, its routes and the
certificate that covers it, all as Caddy serves them, then any proxy settings
in Host config that are not served yet. `rig proxy reload` applies the `proxy`
section of Host config as it is now. `rig proxy verify` makes a
real TLS handshake with every served hostname on the HTTPS port Caddy serves (not a pending one in Host config; `--port` overrides it). A
hostname passes only with a certificate trusted by Mozilla's root store, from a production
CA, valid for more than seven days. A new certificate can take minutes while
DNS propagates, so `--wait 600` keeps checking until then. A reload that
succeeded does not mean the certificates are ready; `verify` is what says so.
Changing `proxy.tls.ca` restarts Caddy rather than reloading it, because a
reload keeps the certificates it already has. Let's Encrypt allows only five
certificates for the same set of names per week, so keep `<RIG_ROOT>/caddy/data`
across reinstalls, as `rigd uninstall` does.

### DNS records

With Rig's own Caddy set up, Rig also manages your Cloudflare DNS records
([ADR 0018](adr/0018-dns-records.md)), from `rig dns` and from the DNS section
of the dashboard's Proxy page. It uses the token `rig proxy token` stored,
which already has Zone:Zone:Read and Zone:DNS:Edit on your zone; there is no
other credential. `rigd` reads the token for each request; the dashboard never
sees it, and Rig never prints or logs it.

```bash
rig dns list                         # every zone the token sees, and where each hostname points
rig dns list example.com             # one zone
rig dns set app A 100.64.0.7         # create, or change the one A record of app.example.com
rig dns set @ MX mail.example.com --priority 10   # TXT, MX and CAA add a record
rig dns set _dmarc TXT "v=DMARC1; p=none" --replace   # change the one TXT record there instead
rig dns set api.melody A 100.64.0.7 --zone example.com   # a dotted relative name needs --zone
rig dns delete app A                 # several records of that name and type: add --content <content>
```

A one-label name such as `app` or `_dmarc` is relative to your zone when you
have one, and `@` is the zone itself. A dotted name must end in one of your
zones, or `rig dns` refuses it rather than guess; `--zone` makes any name
relative to that zone. Rig manages A, AAAA, CNAME, TXT, MX and CAA records
(CAA as `0 issue "letsencrypt.org"`), and lists other types read-only.

When you manage both a zone and a child zone split from it, such as
`example.com` and `sub.example.com`, a name belongs to the longest zone that
holds it. `set` and `delete` look only at that zone's records, so a leftover
record of the same name in the parent changes nothing; `--zone example.com`
acts on the parent's record instead. If that zone could not be read, the
change fails and says why rather than falling to the parent. `rig dns list
example.com` shows that zone alone, without its child zones' records or
hostnames.

`set` changes a record of that name and type with the same content in place.
For A, AAAA and CNAME it otherwise replaces the one record there (`--add`
adds another). TXT, MX and CAA records usually come several to a name, so
`set` adds one unless `--replace` changes the one there. A record beside a
CNAME, or a CNAME beside any record, is refused: DNS allows nothing beside a
CNAME. An MX of `.` is a null MX, which says the name takes no mail: its
priority is 0, and it is refused beside any other MX record at that name.
Cloudflare may store TXT values quoted (`"v=spf1 -all"`), and Rig treats that
and `v=spf1 -all` as one value. A TXT record may take 4096 bytes in DNS, which
is 4080 bytes of text, however it is quoted or split. `--ttl` takes 60 to 86400 seconds
(30 on Enterprise) or `auto`; `--proxied` (A, AAAA and CNAME) answers through
Cloudflare's proxy, which cannot reach a Tailscale address, so leave it off
for names this Mac serves. `set` and `delete` show the change and ask before
writing; `--yes` skips the question, and without a terminal it is required.
A delete always carries the record's name as its confirmation, and `rigd`
checks it against the record just before deleting; the dashboard asks you to
type it.
Rig cannot clear a record's comment; change it, or clear it in Cloudflare.

Every change carries the record as Rig read it. Cloudflare has no conditional
write, so `rigd` reads the record again just before writing and refuses with
`DNS_CHANGED` if it was changed or deleted since, or, for a new record, if one
of that name and type appeared. Read again and retry. When Cloudflare's
answer to a write is lost, Rig reads the record back and reports the write as
made when it was. Every change is in `rig activity` with its record's type and
name.

`rig dns list` reads every zone, and a zone the token cannot read does not stop
the rest: the output warns of it (`unreadableZones` with `--json`), the others
are still listed, and the command exits 0, so check that field when your script
needs them all. It fails only when no zone can be read. `rig dns list
example.com` reads that one zone, and another only if a CNAME of its hostnames
leads there. It exits 1 with the zone's own error when that zone cannot be
read, whatever other zones do. A CNAME into a zone that cannot be read makes
that hostname unknown and names the zone in the same way, and the read still
succeeds.

`rig dns list` and the dashboard also check every hostname Rig serves, each
Target's and your `proxy.routes`: what the zone answers for it, following
CNAMEs inside your zones, and whether that is this Mac. A name covered only by
a wildcard such as `*.example.com` counts as pointing here when the wildcard
does. A name delegated to other nameservers (NS records below your apex) is
reported as unknown. A name that does not point here gets a fix: the
dashboard's Point at this Mac button (it asks first when it changes a record
that exists), or the `rig dns set` line `rig dns list` prints. It rewrites
the name's one A record to this Mac's address, unproxied, or adds an A record,
which then answers for the name instead of a wildcard. Only IPv4 addresses are
compared, but a proxied AAAA record counts: Cloudflare then proxies the name's
A records too, so the name is reported as elsewhere. With a proxied AAAA at the
name itself, no fix is offered until you make that AAAA record DNS only or
delete it. With one only on a wildcard that covers the name, the fix still adds
the name's own A record, which then answers instead of the wildcard.

This Mac's address is the Tailscale IPv4 address (`tailscale ip -4`). Set it
in Host config when Tailscale is not the way in, and narrow the zones Rig
manages when the token sees more than you want here:

```yaml
proxy:
  dns:
    address: 100.64.0.7 # default: tailscale ip -4
    zones: [example.com] # default: every zone the token can see
```

Both are read at every request, so an edit needs no reload; Caddy ignores
them. Without a `proxy` section DNS commands fail with `DNS_UNCONFIGURED`;
without a usable token, `DNS_TOKEN`; with a token Cloudflare refuses,
`DNS_AUTH`. Each says what to set up, and so does the dashboard.

### Start at boot

With `daemon.start: boot` in Host config, `rigd` and Rig's Caddy run as system
jobs, as your user, from boot, before anyone logs in. `rigd install` cannot
install a system job itself, so it prints one line per job for you to paste.
Each line stops at its first failure. It copies the plist into a directory only
root can write, checks its digest there, removes the LaunchAgent it replaces,
and loads the job. Run `rigd install` again afterwards to confirm. Upgrades
need no sudo: the jobs run programs at fixed paths under the Rig root, and
launchd starts them again when they exit. `rigd uninstall`, and switching back
to `daemon.start: login`, print the line that removes the jobs.

A system job's environment is fixed: `HOME`, `USER`, `LANG`, `RIG_ROOT`, and a
`PATH` of `<RIG_ROOT>/bin`, `~/.bun/bin`, `~/.local/bin`, `/opt/homebrew/bin`,
`/usr/local/bin` and the system directories. A Service that needs a program
elsewhere names its full path. Without a login session there is no login
Keychain or GUI, and macOS may refuse protected folders such as Documents.
FileVault holds everything until the disk is unlocked.

### Another Caddy (`providers.caddy`, retiring)

Without a `proxy` section, Rig only writes its route file for a Caddy it does
not run. This mode retires once Hosts have moved to Rig's own Caddy. A Host
config that writes both sections uses `proxy`, and `rig doctor` reports the
other as ignored.

Connect the Host Caddy once. Rig writes its marked route blocks to
`<RIG_ROOT>/proxy/Caddyfile` (or `providers.caddy.caddyfile`) and never edits
the Caddyfile the running Caddy loads. That Caddyfile must import the route
file, with an absolute path because the Host Caddy usually runs as another
user:

```caddyfile
# /usr/local/etc/Caddyfile
import /Users/deploy/.rig/proxy/Caddyfile
```

Rig refuses to add a route whose hostname another block in the route file
already serves (`ROUTE_CONFLICT`), comparing addresses the way Caddy does:
`app.example.test`, `https://app.example.test` and `app.example.test:443` are
one site, while `app.example.test:8443` is another. Removing a route that was
never written leaves the file and Caddy untouched.

Reload Caddy after adding the line. Until then every Rig route is inert:
`rig doctor` reports `caddy-proxy` as failed and `rig status` marks routes
`unpublished`. Rig looks for the import in `providers.caddy.host_caddyfile`, or
in `/usr/local/etc/Caddyfile`, `/opt/homebrew/etc/Caddyfile`, and
`/etc/caddy/Caddyfile` when unset. Host TLS or error snippets that every
generated site block needs, such as `import cloudflare`, go in
`providers.caddy.extra_config`. When the Host Caddyfile imports the route file,
Rig checks each change by adapting the Host Caddyfile (`caddy adapt`), so those
lines may use snippets the Host Caddyfile defines; a change Caddy rejects is
put back and kept beside the route file as `.rejected`. Until the import
exists, the route file is validated alone, where such a snippet is unknown.
Rig runs `caddy` as your user, without the Host Caddy's secrets, so write a
secret in the Host Caddyfile as `{env.NAME}`, which the running Caddy fills
in, not as `{$NAME}`, which whoever parses the file must hold:

```caddyfile
(cloudflare) {
	tls {
		dns cloudflare {env.CLOUDFLARE_API_TOKEN}
	}
}
```

```yaml
# <RIG_ROOT>/config.yaml
providers:
  caddy:
    extra_config:
      - import cloudflare
    reload:
      mode: command
      command: caddy reload --config /usr/local/etc/Caddyfile
```

Rig reads `providers.caddy` as each route change begins, so an edit needs no
`rigd install`: a changed `extra_config` reaches a route the next time that
Target starts or deploys (and every route when `rigd` next starts), and a
changed reload mode or command, Host Caddyfile or route file applies from the
next change on. Rig writes only to the route file `providers.caddy.caddyfile`
names now, so to move it, move the file with its blocks and point the Host
Caddyfile's import at it before you change the setting.
`providers.caddy.reload.mode` is `manual` by
default: Rig writes the route file and leaves every reload to you. With
`mode: command` and a `reload.command`, Rig runs that command after each route
change. The route file and
`rig.yaml` may be symlinks: Rig writes through the link, so the linked file
changes and the link stays in place, with the `.rig-backup` and `.bak` copies
beside the linked file. A config edit keeps exactly one `rig.yaml.bak`, the
text as it was before the latest edit, replacing the previous copy rather than
adding a file per revision.

When Caddy rejects a route change, the failure names Caddy's last error line,
for example `Caddy rejected the updated routes: ... port 99999 is out of
range`, and keeps the rejected text at `<route file>.rejected` so you can read
what Caddy saw; the live route file is left unchanged (`ROUTE_VALIDATE`). In
`command` mode a reload that fails carries the same last line and restores the
previous configuration. A `caddy`
executable that cannot start is reported as `CADDY_UNAVAILABLE` rather than a
route problem, and `rig doctor` lists `provider/caddy` beside `provider/bun`
and `provider/git`. The diagnostic log records that last line under `evidence`;
full command output never enters the log.

## Initialize A Project

From inside a Git repository:

```bash
rig init
```

`rig init` should:

- resolve the repository root, even when run from a subdirectory; a `rig.yaml`
  already present at or above the given directory inside the repository is
  registered instead, so `rig init --path packages/web` and `rig status` from
  `packages/web` agree on the Project
- choose a Project identity, defaulting to a slug from the repo directory
- confirm the Production branch interactively; the default is, in order,
  `--production-branch`, the branch `origin/HEAD` names, the host
  `deploy.production_branch` default, then `main`. The checked-out branch is
  never assumed to be Production: a non-interactive `rig init` on `feature/wip`
  records the host default, and the interactive prompt names the differing
  checkout so a deliberate answer can override it
- write committed Project config, `rig.yaml`, at the repo root (see below for
  what a new config needs)
- register the Project with `rigd`

`rig init` does not add a Git remote. Rig deploys through `rig deploy` and the
dashboard only; a `rig` remote left from an older Rig is never read and can be
removed with `git remote remove rig`.

If run outside Git in an interactive terminal, `rig init` may ask before running
`git init`. It should not create commits.

If config is written but `rigd` registration fails, `rig init` should report the
partial state without rolling the file back. A later `rig init` should resume
registration idempotently when the config still matches the workspace. An
existing config is never rewritten by `rig init`: scaffold flags passed with it
(`--production-branch`, `--domain`, `--service`, `--tool`) are reported as not
applied in a warning that names the kept config, so the outcome "registered"
never hides an ignored flag.

A second repository whose config (or directory slug) names an already
registered Project fails with `PROJECT_CONFLICT`. The hint names the
registered directory and both ways forward: `rig repoint <this directory>
--project <name>` when the repository moved, or another name for the new
Project, which is `name` in its `rig.yaml` when a config exists and `rig init
--project <other name>` when none does.

A Project needs at least one Service, Tool or job. `rig init` scaffolds a new
config with a Service or a Tool from flags; a jobs-only Project starts from a
`rig.yaml` written by hand:

```bash
rig init --service web --command "bun run start" --port 3000 \
  --healthcheck http://127.0.0.1:3000/health --domain app.test
rig init --tool report --bin .rig-build/report \
  --tool-build "go build -o .rig-build/report ./cmd/report"
```

`--service <name> --command <command>` declares one Service; `--port <n>` pins its
`http` port (otherwise the port is `auto`) and `--healthcheck <test>` writes
its `healthcheck.test` (the old `--ready` is refused with that hint). `--tool
<name> --bin <path>` declares one Tool, with `--tool-build <command>` as its
build. Both may be given together, under different names. `--command`,
`--port`, or `--healthcheck` without `--service`, and
`--bin` or `--tool-build` without `--tool`, are usage errors. With neither a
Service nor a Tool and no existing `rig.yaml`, init fails as `empty_project`:
pass the flags, or write `rig.yaml` by hand and run `rig init` again to
register it. The scaffold also writes `production_branch` and every Target
switch (`targets: { working: true, stable: false, preview: true }`): the new
Project runs its checkout and can preview a Branch, and turning the stable
Target on is one word. A first-line comment points editors at the config
schema (see "Config").

Config is always `rig.yaml`. Explicit
`--production-branch` and `--create-git` support noninteractive setup. Project
identity comes from existing config when present, not a conflicting folder name.
`--domain app.test` with `--service web` scaffolds `domain: app.test` and no
`proxy`: `web` is the one Service with a port, so the hostname routes `/` to
it by default. The stable Target serves
`app.test`, each Preview serves `app-<preview name>.test` (see "Domain and
proxy"), and the working Target has no route unless `targets.working.domain`
is set, so two Targets never contend for one route. `--domain` needs a
Service: Previews are on and take their hostnames from it, and a Tool-only
Project has nothing to serve them, so init refuses it as
`domain_without_service`. A `domain` value must be a
hostname such as `app.test`; `${rig.target}` is the only reference it may
contain (for example `${rig.target}.preview.app.test` under
`targets.preview.domain`). A scheme, port, path, wildcard, or comma-separated
list is rejected when the config is parsed, and a Preview whose resolved
hostname is still invalid, or has a label longer than 63 characters, is
rejected when the Target is planned, before anything reaches Caddy.

## Project And Host Scope

Project-scoped commands require a Project context:

```bash
rig status
rig up
rig down stable
rig restart preview feature/login
rig logs stable
rig deploy
```

They infer the Project from the current workspace or use:

```bash
rig status --project pantry
rig deploy stable --project pantry
```

`--project` selects the configured Project identity known to `rigd`, not the
folder name. Workspace discovery searches for `rig.yaml` from the current
directory upward, but never above the nearest Git working repository: a nested
repository without its own config (a vendored checkout inside a registered
Project, say) is "no Project", not the enclosing one, which is also what `rig
init` there would register.

`rig list` is host-scoped. It shows Projects plus summary metadata such as
Target count. It does not show every Target for every Project, and it never
observes a Target, so it is quick and says nothing about what is running
(`rig status` does). It does check that each registered directory still
exists: a Project whose directory is gone is marked `(directory missing: rig
repoint or rig forget <name>)`.

## Targets

Rig commands act on Targets:

| Target             | Meaning                                                                        |
| ------------------ | ------------------------------------------------------------------------------ |
| `working`          | The working Target: this checkout as it is on disk, without a deploy.          |
| `stable`           | The stable Target, deployed from the Production branch.                        |
| `preview <branch>` | A Preview of another Branch, named after it. Branch names may include slashes. |

A Project has at most one working Target, one stable Target, and any number of
generated Previews. Their names are fixed: `working` and `stable` are the names
in `rig.yaml`, on the command line, in status, in the dashboard and in logs, and
a Preview is named after its Branch (`<branch slug>-<8 hex digits>`) unless
`--deployment <name>` names it. Any other selector fails as `TARGET_UNKNOWN`.
A new Preview cannot be named `working` or `stable`, nor `dev`, the suffix of
the working Target's Tools (`PREVIEW_NAME`).

### Which Targets are on

A Target runs only when `rig.yaml` turns it on. Its key under `targets` is
`true`, or a map of settings that patches the Project for it (see
"Config"), to turn it on; `false`, or leaving the key out, keeps it off. There
is no special case: a `rig.yaml` with no `targets` key at all has every Target
off, the working Target too. `rig init` writes the working Target and Previews
on and the stable Target off; a Project that serves its Production branch says
so:

```yaml
targets:
  working: true
  stable: true # rig deploy now deploys the Production branch
  preview: true # rig deploy preview <branch> now makes Previews
```

`targets` lists every Target that is on: `targets: { stable: true }` alone
leaves the working Target off. `rig up`, `rig restart`, `rig
deploy`, and `rig logs` of a Target that has never run all refuse an off
Target with `TARGET_OFF`, and the hint names the line to add (for example
"Add `stable: true` under targets in rig.yaml."). Nothing is planned,
published or started. `rig status` and the dashboard list the Targets that
are on, and also any Target that is off but still recorded, running or
stopped, because its config changed: such a Target can always be seen, read,
stopped with `rig down`, and, for a Preview, destroyed. Turning a Target off
never stops it by itself: a recorded Target meant to run is still restarted
under its restart policy and, for the stable Target, after a Host restart,
until `rig down` stops it. `rig doctor` reports a Target that is off but
recorded running, with the line that turns it on and the `rig down` that stops
it. That is also how a Project whose `rig.yaml` has no `targets` key, from
before such a file had every Target off, finds its working Target: it keeps
running, and `rig up` and `rig restart` refuse it until `working: true` is
under `targets`. Whether a Target is on is read from the checkout's
`rig.yaml`, also for a deploy, which then plans from the committed config of
the revision it deploys.

### Default Targets

In a checkout, `rig up`, `rig down`, `rig restart` and `rig logs` without a
Target mean `working`, and `rig deploy` without one means `stable`. A Preview
is never a default: name it with `preview <branch>` or `preview --deployment
<name>`. `rig status` takes no Target and always shows every listed Target of
the Project.

## Deploy

Stable deploy:

```bash
rig deploy
rig deploy stable main
```

Deploy is one command, `rig deploy [target] [branch]`, where `[target]` is
`stable` (the default) or `preview`; the stable Target or Previews must be on
in `rig.yaml` (see "Which Targets are on"). Naming the working Target fails as
`DEPLOY_TARGET`; use `rig up` for it. `rig deploy` deploys the configured
Production branch:
`production_branch` in the Project config, else the Host config's
`deploy.production_branch`, else `main`. It can run from
detached HEAD because it does not deploy the current checkout; it then prints
which Production branch it deploys. If the current checkout is on another
Branch, a terminal asks for confirmation and a non-interactive run is refused
as `PRODUCTION_CONFIRMATION`, with `rig deploy stable <production>` as the way to
say it explicitly. The stable Target only takes the Production branch: any
other Branch is refused as `BRANCH_POLICY`.

A deployed Target is planned from the `rig.yaml` committed on the deployed
revision, so its Services, Tools, ports, and Target name match the code it
serves. The working copy's config only identifies the Project (its name, which
Targets are on, and the Production branch policy); uncommitted edits to it
never reach a stable or Preview plan. A revision whose committed
config names a different Project is refused as `PROJECT_IDENTITY`, and an
invalid committed config fails the deploy with the revision's path in the
message: fix the config on that Branch and deploy the new Commit.

Each deploy checks out its revision under
`<RIG_ROOT>/targets/<project id>/<target id>/revisions/<uuid>` as a worktree of Rig's
own mirror, which fetches a Commit from the repository only when it does not
hold it yet. A Commit the mirror holds can be deployed again, as a dashboard
rollback does, even after the repository dropped it (a rewritten Branch, say,
once Git pruned the old Commits). Each checkout installs its dependencies
once, recording that in a `.rig-prepared` file at the workspace root. Once the new revision is committed,
the superseded checkout, its install output, and its worktree registration are
removed, unless a job run or a kept Service (below) still runs in it; a
candidate that fails to start is removed the same way when the previous plan
is restored. A revision that could not be removed is reported as a deploy
warning naming its path, and the deploy still succeeds. Destroying a Preview
also drops its worktree registration from the mirror.

Every deploy resolves its Project from `--project` or the working directory
and, before anything changes, prints a line such as
`Deploying share (/Users/me/share) to stable from main.` on stderr. A deploy run
from the wrong checkout is therefore visible in the first line of output, and
the final line names the deployed revision, for example
`share stable deployed main@470a510 (was 83496f8)`.

Preview deploy:

```bash
rig deploy preview
rig deploy preview feature/login
```

`rig deploy preview` uses the current Branch: the one checked out where the
command runs, so a linked worktree deploys its own Branch. With `--project` it
is the Branch of the registered checkout. It fails from detached HEAD. A
Preview deploy from the Production branch itself is rejected; create a branch
such as `preview/main` when you want a preview of production code.
`--deployment <name>` names the Preview explicitly instead of deriving the
name from the Branch; only `preview` takes it. A new Preview's name follows
the Project name rule (1 to 128 letters, digits, `_` or `-`), may not be any
spelling of `working`, `stable`, `dev` (the working Target's Tools are
`<tool>-dev`) or `all` (the dashboard Monitor's every-Target choice), and may
not differ only in case from another of the Project's Previews, which would
share its Tool paths on a Mac's disk: each is refused with `PREVIEW_NAME`. A
Preview deployed under such a name before these rules keeps working, and `rig
doctor` reports it (`<preview>/name`) with the deploy that replaces it.

Deploy options:

```bash
rig deploy --no-up
rig deploy preview feature/login --no-up
rig deploy preview feature/login --force
```

`--no-up` materializes without starting. If a new Commit replaces a running
Target, the old process is stopped rather than left running on stale code, so
nothing serves until `rig up`; the deploy output warns and names that command.
`--force` redeploys even when the same Commit is already deployed, and
restarts every Service.

The Host config's `deploy.previews.max` caps Previews per Project (default 25);
every recorded Preview counts, running or not. Under `replace_policy: oldest`, a
new Preview destroys as many Previews as needed to fit under the cap once the
new one is committed, choosing Previews whose deploy never completed first,
then stopped Previews, then running ones, oldest first within each group. Each
removal follows the same verified-shutdown, retire, then delete sequence as
`rig down preview <branch> --destroy`, so a replaced Preview's data root and source
history do not linger on disk. Every removal is announced before the deploy's
own outcome line (`share feature-b-9876fedc retired feature/b (Preview
limit)`) and is
recorded in `rig activity` as a `destroy` operation with the message
`Preview limit`. If a removal fails (for example a process that will not stop, or a
data root that cannot be deleted), the new Preview stays deployed, the old
record is kept with pending-destruction evidence, and the deploy result carries
a warning naming the Preview and the `rig down preview <branch> --destroy`
command that finishes it; the Project is over its cap until then. Under
`replace_policy: reject`, a deploy at the cap fails with `PREVIEW_LIMIT`.

A deploy builds the new Commit before it touches the Deployment that is
running, so a failed build leaves the previous Deployment serving. A first
deploy whose build or activation fails leaves the Target recorded at the new
Commit but incomplete: its effects were rolled back and nothing is running.
`rig status` and `rig doctor` say so. After a failed start check `rig up`
finishes it, installing, routing, and starting the recorded plan under its own
checkpoint, after which a deploy of the same Commit is `unchanged` again. After
a build failure `rig up` is refused as `PREPARATION_INCOMPLETE`; redeploying
the same Commit builds it again in a fresh Deployment.

A deploy that fails after the new Commit's paths were published, so that it
answered requests before the deploy stopped it, says so. The error and the
deploy's Activity entry add when it began to serve and for how long, for example
`The new Commit 470a510 was served from 2026-11-05T15:25:08.000Z for 2m14s.`,
counted until its last path was withheld, before the previous Deployment
started again. The deploy history records `servedAt`, when the new Commit began
to serve, for a successful deploy too, and the dashboard's history page shows
it. A deploy whose publication reached only Services it kept running serves no
new code, and records none. When rigd stops during such a deploy, the `rig down`
that settles it records the deploy in the history and Activity: served for at
most as long as until its own withhold, or, when the publication was never
confirmed, that the new Commit may have been served.

Every port recorded by any Target in any Project is reserved while that record
exists, whether the Target is running or stopped. A Target whose deployment
transition is unresolved also keeps the ports of the plan that `rig down` may
restore, so no other Target can be planned onto them in the meantime. A pinned
port another Target holds is refused as `PORT_RESERVED`, naming the owning
Target and Project. Rig keeps ports apart among its own Targets only; it does
not reserve them against other processes on the machine.

CLI deploy uses local Branches only. It should warn, not block, when the Branch
is ahead or behind its configured upstream. It should not fetch implicitly.

### Which Services a deploy restarts

A deploy of a new Commit restarts only the Services it changed, as Docker
Compose does ([ADR 0016](adr/0016-keep-unchanged-services.md)). It keeps a
running Service running when all of these hold, and otherwise restarts it:

1. The Service is in both plans and its definition is unchanged: its
   `command`, `working_dir`, `environment` (with references resolved, so the
   Project's `environment`, ports and `${rig.url}` count), `env_file` paths,
   `ports`, `depends_on`, `healthcheck`, `stop_timeout`, `restart`, its own
   `build` and the Project's shared `build`, together with the environments
   the checkout was prepared in: dependency installation's, the shared build's
   and its own build's, as recorded when they ran (compared as keyed digests,
   so a changed Project variable restarts a Service even when its own
   `environment` overrides it, and `rig restart`, which rebuilds nothing,
   never makes an old build look current). Only the checkout path may differ.
2. Its composed environment is unchanged, env file contents included. Rig
   compares a keyed digest (HMAC-SHA256 under a random key in
   `<RIG_ROOT>/auth/environment-digest.key`) and never stores a value. A
   rotated key in `typesense.env` therefore restarts `search` on the next deploy.
3. None of the files it `watch`es changed between the Commit its process was
   started from and the new one. Without `watch` that is the whole checkout, so
   any change to the tree restarts it, which is how every deploy behaved before.
4. It runs the process Rig recorded for it and is not unhealthy or waiting for
   a health restart.
5. Nothing it `depends_on` is restarted: a restart spreads to every dependent.
6. The deploy starts the Target: `--no-up` and `--force` keep nothing.

New Services start and Services the new plan dropped stop. The Services to
restart stop in reverse dependency order and start in order, so a kept `db`
under a changed `api` is checked and left running, and a changed `db`
restarts `api` and `web` too. Anything Rig cannot establish (a diff that
fails, an env file it cannot read, a process it cannot observe) restarts the
Service. The first deploy after upgrading from a Rig that did not keep
Services restarts everything once, since older records say nothing to compare.
How a rigd records a plan never counts as a change: Rig 1.0.0 wrote each
`${...}` value into a shell command, and later versions hand it to the command
in a `_RIG_` variable instead (see [References](#references)), so a deploy compares each Service
with the new plan in the form its run was recorded in. Upgrading from 1.0.0,
or a Mac restart that starts the Services again from a plan 1.0.0 recorded,
restarts nothing.

A kept process keeps running in the checkout it was started in, which Rig
holds on disk while it runs; the new Deployment adopts it. Every later start of
that Service (a crash or health restart, `rig restart`, `rig up` after
`rig down`, a Mac restart) starts it from the current checkout, and the earlier
checkout is removed within about 30 seconds of the last process leaving it.
`rig restart` restarts every Service and gives the earlier checkout back at
once. A failed deploy stops only what it started, so a kept Service is never
stopped by it, unless its own start check failed during the deploy: then the
rollback starts it again from the previous plan, with its dependents. The
deploy line says what it did with each Service, and why it restarted those it
restarted, for example
`melody stable deployed main@470a510 (was 83496f8): restarted api (files), web (dependency api); kept db, search`,
and the deploy's Activity entry says the same. `started` names a Service new to
the plan. A restart's reason is what broke the rule above: `definition`,
`environment`, `files`, `dependency <Service>`, `unhealthy`, `not-running` (no
process Rig recorded for it runs), `unobserved` (its process could not be
looked at), `unrecorded` (its run predates these records, or the previous deploy
never finished), or `requested` (`--force`). A `--no-up` deploy starts nothing,
so its line has no such part. The deploy history (the dashboard's history page)
records `kept`, and `rig status` shows `kept from <sha>` beside a Service that
runs from an earlier Commit than its Target:

```text
stable  healthy  main@470a510
  db  healthy  :5433  kept from 83496f8
  search  healthy  :8108  kept from 83496f8
  api  healthy  :4000
  web  healthy  :3000
```

Melody narrows two Services with `watch`:

```yaml
services:
  db:
    command: sh scripts/rig-postgres.sh
    watch: [scripts/rig-postgres.sh]
  search:
    command: /opt/homebrew/bin/typesense-server --data-dir ${rig.data}
    watch: [] # an absolute binary, data under ${rig.data}
```

A web-only change then keeps `db` and `search` running; a change to
`scripts/rig-postgres.sh` restarts `db`, `api` and `web`.

## Lifecycle And Logs

Lifecycle commands act only on existing Targets. They do not create missing
Preview Deployments. `rig up` may create the working Target directly from the
registered repository.

The working Target follows the repository's current `rig.yaml`: `rig up` on a
stopped Target and `rig restart` re-plan it from the config on disk before
starting, keeping its Target id, data root, and recorded ports where the config
still allows them. `rig restart` plans before it stops anything, so one Rig
refuses leaves the Target running as it was: a `rig.yaml` that cannot be read,
a plan that cannot be made (a pinned port another Target holds, say), a route
that could not be published, a deployed Target whose preparation is not
complete, or an `env_file` that cannot be read (the first build's always, and
any other unless an earlier build could write it; a [value Rig refuses](#environment-builds-and-startup)
in a file that exists always). `rig up` on a Target that is already running keeps the plan
its processes were started from; `rig doctor` reports `config-drift` for it and
names `rig restart working` as the fix. A valid config
that adds a Service the recorded plan has no port for is also reported as
`config-drift`, naming the added Services; `config-invalid` is reserved for
a config that does not parse or resolve, and carries the parser's message.
Deployed Targets (the stable Target and Previews) keep their recorded plan
until the next deploy. They are planned from the committed config in their
checkout, so `rig doctor` compares a deployed Target with that revision's
config, not with the working copy; uncommitted edits are not drift for it.
A deployed revision whose `rig.yaml` still uses the names from before
[ADR 0011](adr/0011-compose-key-names.md) (`run`, `env`) or
[ADR 0012](adr/0012-compose-healthcheck.md) (`ready`, `ready_timeout`) cannot
be fixed in
place: `rig doctor` reports it as `config-predates-rename`, says the Target
still runs its recorded plan, and names the deploy (`rig deploy stable`, or the
Preview's Branch) of a Commit that uses the new names, which clears it.
Deploying or rolling back to a Commit whose `rig.yaml` uses the old names is
refused until that file is updated.
When the checkout's
config resolves to a different plan than the recorded one, doctor names `rig
deploy <target> --force` as the fix, because a same-Commit deploy without
`--force` is `unchanged`.

```bash
rig up
rig down stable
rig restart preview feature/login
```

If `rig up preview feature/login` names a Preview that has not been deployed,
Rig should fail and tell the user to deploy it first.

`up` reports `started` only for processes Rig has confirmed alive. A Service
with a `healthcheck` is checked every 100 ms until its test passes or its
`start_period` (default `30s`) expires (see [Health checks](#health-checks)), and
between polls Rig asks its supervisor whether the process still exists: a
process that exits fails the start at once as `PROCESS_EXITED`, naming the exit
code, instead of waiting out the timeout. A health answer counts only while
Rig's own process is running, so a foreign listener on the port cannot certify
a dead Service. An HTTP probe is ready on any answer below 400, a redirect
included, since a process that redirects is serving; a status of 400 or more,
a refused connection, or a shell check that exits non-zero is not ready. When
`start_period` expires, `HEALTH_FAILED` names the last observation, for
example `web did not become ready (last check: HTTP 503).` or `(last check:
exit code 3: probing)`, and the Target log records each change in that
observation as a `health` line, so a probe that never answers, a 5xx, or a
check command's last output line is visible in `rig logs` rather than
discarded. A Target log that cannot be written never fails a check: the check
counts as what it found, and the evidence is written by a later check.
A Service without a healthcheck, or whose healthcheck has no
`test`, is ready once every port it declares accepts a connection on
`127.0.0.1` or `::1`, within 30 seconds (or that healthcheck's `start_period`).
When a start has more than one Service, every Service it started is verified
again once the last one before publication passed, before anything is
published: one that exited while a later Service was still starting fails the
start as `PROCESS_EXITED`
(`web was ready, then exited with code 23 before working finished starting.`),
and the start is rolled back, so a deploy restores the revision it replaced.
The Services at the end of the plan that no path needs start after the paths
are published (see [Environment, builds, and startup](#environment-builds-and-startup)), and once they passed, every
Service is verified again. A failure from then on comes after the start served:
its paths are withheld again before it is rolled back, the hint no longer says
that nothing of the start was published, and a deploy's error says from when
and for how long the new Commit was served.
A Service with neither a check nor a port must survive a short
start grace period (half a second) before it counts as started; a command that
exits earlier, such as a missing binary or a port already in use, fails `up`
and rolls the start back. `HEALTH_FAILED` details carry `outcome`:
`unanswered` when no check answered within the budget, `unready` when the last
answer said not ready.

After the start check and before its paths are published, Rig inspects what the
Service's process and its descendants listen on (TCP). A listener bound
beyond loopback, such as `*`, `0.0.0.0`, or a LAN address, fails the start as
`LISTENER_NONLOCAL`; `127.0.0.0/8`, `::1`, and IPv4-mapped loopback are
accepted. When the owning process or its sockets cannot be established the
start fails as `LISTENER_UNKNOWN` rather than being assumed safe. A routed
port, and a port used as start evidence, must be listened on by the
Service's own process tree: an answer from anyone else keeps the Service
unready. A routed port's listener must also be on `127.0.0.1` (or its
IPv4-mapped form), the address Rig's proxy connects to: a Service that listens
there only on `::1` stays unready, since any program could take `127.0.0.1` at
that port, and the start fails `HEALTH_FAILED` with, for example, `(last check:
web listens on port 3000 only at ::1, but Rig's proxy connects to
127.0.0.1:3000; bind it to 127.0.0.1)`. A port nothing routes may listen on
`::1` alone. This inspection happens at activation. It is evidence about that
moment, not containment: a process can bind another address later, and Rig
does not watch for it. UDP and Unix sockets are not inspected.

Route and installed-executable changes run inside a durable effect
checkpoint under `<RIG_ROOT>/effect-checkpoints`. The journal records each
write before it starts and the result after it finishes, so a daemon killed in
between is recovered by the next `rig down` (rollback) or the recorded commit
decision (roll-forward) without treating its own half-finished write as an
external edit. Only a change made to an owned file _after_ the journal
captured it is refused as `EFFECTS_CHANGED`.

Installed executables share one bin directory, so while a Target's checkpoint
is unfinished, no other Target may install at a path it covers: that install is
refused as `ARTIFACT_CONFLICT`, naming the Project and Target to run
`rig down` for. This holds across a rigd restart, because rigd reads the
unfinished journals left on disk before it starts any change, including
journals it could not recover itself (from a newer rigd, say); if a journal
or an executable's ownership record cannot be read then, the change fails
rather than guess. A recovery holds the paths it undoes while it runs. If
another Target nevertheless owns an executable the interrupted change was
writing (an older rigd could let it install there), recovery refuses as
`EFFECTS_CHANGED`, removes nothing and keeps the checkpoint. Rename that other
Tool (its key under `tools`) and deploy it again, or remove its Target;
then run `rig down` for the first Target again.

Each journal carries a format version (currently 1). A journal written by a
newer rigd whose version this one does not read is refused as
`EFFECTS_CHECKPOINT` with both versions named and nothing changed; a journal of
the same version with fields this rigd does not know is read normally and those
fields survive any rewrite, so a downgrade cannot strand a Target. A journal
with an invalid value is refused with the file path and the offending field in
the hint. When rigd starts, it reclaims checkpoints and preparation claims whose
Target no longer exists in state; a pending journal that recorded a change, or
one that cannot be read, is left in place and recorded in the diagnostic log
with its reason, since only rollback or a person should decide about it.

`down` stops a Target and retains its inventory, data, logs, and source history.
A process that could not be stopped aborts `down` and `restart`. Rig runs no
hooks: they are not part of the config.

`rig down preview <branch> --destroy` verifies shutdown, retires the Preview's
owned route and installed artifacts, deletes its canonical Target root (owned
data, logs, and source history), and removes its inventory record. `--destroy`
is the confirmation; there is no additional TTY prompt or `--yes` flag.

Other Targets, Project repositories, unrelated Host state, and shared Persistent
storage outside that owned root are preserved. Symlink destinations are never
deleted. Uncertain shutdown or ambiguous ownership prevents deletion. A destroy
refused before anything was retired (a missing provider, an unverified stop)
leaves the Preview stopped but unlocked: fix the cause and destroy again, or
bring it back up. A cleanup failure after retirement began retains a stopped
Preview with pending-destruction evidence; retry the same explicit destroy
command to finish. It cannot be restarted or redeployed while deletion is
pending. Already deleted bytes cannot be restored by retry. Until then
`rig status` marks the Preview `destructionPending` and warns with the
destroy command that finishes it, and `rig doctor` fails its
`<preview>/destruction` check without counting the retired components as
separate failures.

Logs:

```bash
rig logs stable
rig logs preview feature/login
rig logs preview feature/login --follow
rig logs --service scheduler --since 1h
rig logs stable --stream stderr --follow
rig logs stable --since 2026-09-28T03:00:00Z --until 2026-09-28T04:00:00Z
```

`rig logs` prints recent stdout and stderr together by default and exits.
`--follow` streams. Logs may be read for stopped Targets when logs exist.

Filters narrow what is printed; without them the output is the whole Target
interleaved, as before:

- `--service <name>` keeps one component's lines. Repeat it for more than one.
  A name is a Service or Tool from `rig.yaml` (a Tool's build and install
  output is logged under its name), or `setup` for dependency installation
  and the shared build. An unknown name fails as `USAGE` and lists the names
  the Target has.
- `--stream stdout` or `--stream stderr` keeps one stream; health-check
  evidence is left out.
- `--since <time>` and `--until <time>` keep lines recorded in that window,
  both ends included. A time is a duration back from now (`90s`, `15m`, `1h`,
  `2d`, `1w`, or combined as `1h30m`) or an ISO time with a zone
  (`2026-09-28T03:00:00Z`, `2026-09-28T05:00:00+02:00`); a time without a zone
  is refused rather than guessed. Lines with no recorded time (the files
  launchd wrote for a job under an older Rig, see below) are left out once
  either is set.
- `--lines` counts the lines the filters keep, so
  `--service scheduler --lines 20` is the scheduler's last 20 lines however
  much another Service wrote since.
- `--follow` prints the matching history first, then keeps printing new lines
  that pass `--service` and `--stream`. `--until` cannot be combined with
  `--follow`.

A line longer than 2,000 characters is shortened, ending
`… (61,440 more characters)`; `--full` prints every line whole. `--json`
prints one entry per line (JSON Lines: `timestamp`, `component`, `stream`,
`line`, and `omitted` on a shortened one), so
`rig logs --since 1d --json --full > logs.jsonl` gives a program every line.
When older lines match than `--lines` let through, stderr says so, and stdout
holds only the lines.

A filtered read walks back through every retained file from the newest line
and stops once it has `--lines` matches or has passed `--since`, so it never
loads whole files; `--since` reaches back as far as the retained files go.
When nothing matches, `rig logs` says `No matching log lines.` instead of
`No logs yet.`

Every follow page is validated the same way as the first; a malformed page ends the
follow with `DAEMON_PROTOCOL` and no further poll, which is distinct from
cancellation.
`--lines` sizes the first page only; a follow then fetches up to 1000 new
entries per poll so a busy Target is not throttled to the page size. A follow
ends on Ctrl-C, SIGTERM, or when whatever reads its output goes away (for
example `rig logs stable --follow | head`): the write that fails is dropped, the
command exits 0, and rigd sees no further polls. A quiet follow notices the
missing reader at its next poll, a quarter of a second later, even with no new
line to write. A follow never runs ahead of a slow reader: it polls again only
once the reader took the page before, so nothing piles up in `rig` and no line
is cut.

Every value `rig` prints on one terminal line (Project, Target, Branch and
Component names, warnings, log lines, prompt labels) is shown as terminal-safe
text: escape sequences (7- and 8-bit), zero-width characters and bidi
controls are dropped, and any other control character becomes a space, so an
untrusted repository cannot rewrite, hide, or reorder what `rig status`,
`rig list`, `rig logs`, or a prompt displays. `--json` output is not altered.
Output identifies component, timestamp, and stream with `>` for stdout, `!`
for stderr, and `~` for health-check evidence; a record with missing
evidence is marked unknown. Times are the UTC clock the record was
written at, printed with a `Z` (`23:30:00Z`) so they are not mistaken for
local time. Build and install
output is recorded line by line as the command produces it, each line at
the time it was seen, so a long build is visible in `rig logs --follow` while
it runs rather than as one burst afterwards.

Log files are bounded by size, not by age. Two Host settings in
`<RIG_ROOT>/config.yaml` control it:

```yaml
logs:
  max_bytes: 67108864 # 64 MiB, the default
  generations: 1 # the default
```

- `max_bytes` is how big a log file may grow. Once `target.jsonl` reaches it,
  Rig renames the full file to `target.jsonl.1` and starts a new, empty
  `target.jsonl`. This is called rotation.
- `generations` is how many of those older, rotated files are kept. With `1`,
  only `target.jsonl.1` is kept, and the next rotation replaces it. With `3`,
  Rig keeps `.1` (newest) to `.3` (oldest) and deletes the file that would
  become `.4`. With `0`, a full file is deleted and nothing older is kept; a
  line another writer appends at the moment of deletion goes with it.

So a Target keeps at most about `max_bytes × (generations + 1)` of log: 128 MiB
with the defaults. The limit is shared by every Service of the Target, so a
chatty web Service can push a quiet worker's lines out; raise either setting to
keep more history for `--since`. `max_bytes` is at least 1 MiB; `generations`
is 0 to 20. `rig logs` reads every retained generation, oldest first, and a
`--follow` continues across a rotation without repeating lines. A follow
loses lines only when they are deleted before it reads them: with
`generations: 0`, or when it falls more than `generations` rotations behind.
A change needs no restart: rigd and every Service's capture wrapper read
`config.yaml` again within a few seconds, so every writer of a file rotates it
the same way. (A Service started by a Rig release before these settings
existed uses the defaults until it restarts.) While `config.yaml` is invalid,
the last valid settings stay in force, so log output is never lost to a config
mistake.

Rig writes a Service's output as fast as the disk takes it and holds about 1 MiB
waiting. A Service that prints faster than that waits on its own output, as with
any full pipe, rather than growing its capture wrapper or losing lines.

A Target that an older Rig ran under the removed `launchd` supervisor may
still hold the files launchd wrote for a job (`<component>.stdout.log` and
`<component>.stderr.log`, with their rotated generations such as
`web.stderr.log.1`). They are shown under their Component with an unknown
time; nothing writes or rotates them any more.

A log file that cannot be opened, or that is not a regular file, fails
as `LOG_UNREADABLE` naming the file and the reason; `LOG_CURSOR` is reserved
for a follow whose cursor no longer matches the files. A file `--service`,
`--stream` or a time bound leaves out entirely (another Service's old launchd
file) is not opened at all. A read that sees files rotate under it reads again;
`LOG_BUSY` means they kept rotating, and reading again is all it asks.
A record that cannot be parsed (for example one cut short by a crash and glued
onto the next), or a run longer than the reader's 4 MiB window, is shown in
place as an unknown-stream line "Rig skipped an unreadable log record (N
bytes)." and reading or following continues past it; Rig never edits the
retained file. A recent read reports a newest run it only walked partway as
"(more than N bytes)": an old launchd file whose output never ends a line is read
a window back, not whole. Rig records the output of Services, Jobs, builds and
setup alike, so none of it is lost or changed on the way: a character split
between two pieces of output stays whole, and a line longer than 64 KiB (as
UTF-8), with or without its newline, is recorded as several consecutive
records of the same Service and stream, cut between characters, which together
hold the whole line. So every record Rig writes fits the reader's window and
shows under `--service` and `--stream`. A record a crash cut short is ended
before the next one is written, so it never swallows that record.
`--service` and `--stream` pass over other Services' records without parsing
them, so reading a quiet Service beside a noisy one stays quick.
A Target log directory removed while a component runs is recreated by the
next line of output. While output cannot be recorded at all (the path is not a
directory, or is not writable), `rig status` prints the reason under the still
running component, naming the log directory, and clears it once a line is
recorded again.

## Monitor

```bash
rig monitor
rig monitor --since 24h
rig monitor --all
rig monitor --since 2026-10-12T02:00:00Z --until 2026-10-12T04:00:00Z
rig monitor --project fletcher --json
```

`rig monitor` shows the Project's CPU and memory: the total over all its
Targets, then each Target with its Services and Jobs under it. Each row shows
CPU and memory now, then the median and peak over the window from `--since` to
`--until`. Each is a duration back from now (`90s`, `15m`, `1h`, `2d`, `1w`) or
an ISO time with a zone, as `rig logs` takes them; the window is the last hour
by default. `--all` shows the whole Host instead: its total, Rig itself, and
each Project. Without `--until`, on a terminal the table is redrawn every
sample until Ctrl-C, and a duration moves with the clock; with `--until`,
piped, or with `--json`, it prints once. A window older than
`monitor.detail_hours` is read from the per-minute history.

`rigd` samples the CPU and memory of every running Service and Job run on every
Target once a second, and keeps the history under `<RIG_ROOT>/monitor/`.

- A Component's use is everything below the capture wrapper `rigd` started it
  under: the process it runs and every child of it, including a child that left
  the process group. The wrapper itself counts towards Rig itself, with `rigd`
  and Rig's own Caddy.
- CPU reads as Activity Monitor shows it: 100% is one full core, so a busy
  Component can read 350%. It is measured from the CPU time each process gained
  since the last sample. Memory is the physical footprint, the figure Activity
  Monitor shows.
- Each Target, each Project (all its Targets together), the whole Host and Rig
  itself have their own total, so a combined chart's median and p95 come from
  the combined samples rather than from adding up each Component's.
- Every 1-second sample is kept for `monitor.detail_hours` (24 by default).
  Every minute is also kept as a distribution for `monitor.retention_days` (7
  by default), so a week-long chart still estimates its median and p95 from
  every sample (within about 5%) and keeps the exact peak. Samples are written
  about every 30 seconds rather than every second. A change to either setting
  applies at `rigd`'s next hourly prune.
- On a Mac where `rigd` cannot read the kernel's process figures directly, it
  runs `ps` every 5 seconds instead, and memory is then the resident size,
  which reads higher.
- A destroyed Preview keeps its history until retention removes it.
  `rig forget` removes the Project's history.
- A Job run shorter than one sample may record nothing.

## Status, List, Doctor

```bash
rig status
rig list
rig doctor
rig doctor --project pantry
```

`rig status` is Project-scoped and shows all Targets for that Project. It fails
outside a Project unless `--project <name>` is provided.

`rig list` is Host-scoped and daemon-backed. It fails if `rigd` is unreachable.
Like every read (`status`, `doctor`, `config`, `logs`, `activity`, `monitor`,
`proxy`, `dns list`, `backup list`), it validates the reply before rendering:
a reply that is not the report, or whose collection is missing or holds a
malformed record, fails as `DAEMON_PROTOCOL` ("rigd returned an invalid
response") with a nonzero exit, so a version mismatch can never look like "No
Projects registered", "No logs yet", "The DNS token sees no zone", or a `null`
report; only a validated empty collection prints those.

`rig doctor` always runs Host diagnostics. When a Project context is available,
it also runs Project diagnostics and the clean report names the Project ("Host
and pantry healthy"). Outside a Project, in a directory whose config is invalid,
in a directory whose valid config names a Project that is not registered, or
when rigd is unreachable, it still runs the Host checks and ends with a note
that says Project checks were skipped and why ("Project checks were skipped:
Project 'app' is not registered. Run rig init in this Project directory."), so
a clean Host report is never mistaken for a clean Project. For the Stable
Target, a `stable/branch` check compares the Branch it was deployed from with the
current Production Branch (`production_branch`, else the Host default); a
Production Branch changed since the deploy is `production-branch-drift` with a
hint to redeploy. A recorded Target whose role `rig.yaml` leaves off has a
`<target>/switch` check: while it is meant to run it fails as `target-off`,
with a hint naming the line that turns it on (such as "Add `working: true`
under targets in rig.yaml") and the `rig down` that stops it; once it is
stopped the check passes. The report ends with any Services on the Host under an
old capture wrapper (see [Old capture wrappers](#old-capture-wrappers)), which
fail nothing. `doctor` is read-only by default. One report reads the repository config once, so the
identity check and every working Target comparison see the same revision even
while the file is being edited. A config the parser rejects, a `rig.yaml` with
bytes that are not UTF-8 in a key or a value included (named by file and line), is
`config-invalid` and carries the parser's message; such bytes only in a comment
change nothing, so the file still reads and a Commit holding it can still be
deployed, but the dashboard refuses to edit it, since saving could not keep them.
A config that could not be
read at all (permissions, I/O) is `config-unreadable`; a config that names
another Project is `identity-drift` and is not compared. Host, ownership,
recovery and deployed-Target checks still run in each of these cases. A failing component check carries what was observed
(the exit code, an unverified lease, an expired status deadline) in its
message, and its hint follows from that: an exit points at `rig logs
<target>`, an unknown observation at daemon state, an expired deadline at
running doctor again.

Background failures inside `rigd` are not dropped. When the diagnostic log
cannot be written, or supervision, an ongoing health check or a scheduled job's
work fails, `rigd` keeps one bounded notice per channel (a count, the first and
last time, and the latest message; never log contents) and `rig doctor`
reports it as a failing `rigd/diagnostics`, `rigd/monitor`, `rigd/health` or
`rigd/jobs` check with what it means: operation outcomes are never changed by
a logging failure; a Target whose supervision failed has its exits neither
recorded nor acted on; a health check's result, or its Activity entry or Target
log evidence, may be missing, or a health restart failed; a job's start, recorded end, timeout or clean-up
did not happen. Each failure is kept under the work it is about (a Target, a
Service's checks, a job) and cleared only when that same work succeeds again,
or is no longer needed: another Target's or job's success, or a pass that
skipped the work because an Operation held its Target, never clears it. `rigd`
retries every second, and a health change Activity could not take is written
once it can, at the time it happened: the newest 8 per Service are kept, and
Activity and the notice say how many older ones were dropped. A clean-up (a
backup deletion, a checkout given back) counts as done only once it is done;
a checkout a run or Service still uses is not a failure. The notices live in
memory and reset when `rigd` restarts.

An unreadable `<RIG_ROOT>/runtime/state.json` (invalid JSON, a wrong version,
or a malformed record) never makes `rigd` exit: startup records the failure in
the daemon diagnostic log and keeps serving, `rig doctor` reports
`runtime-state` as failed with the file path and the first problem, and every
other command fails with that same message. Doctor then runs the Host checks
alone, in a Project or with `--project`, and its note says Project checks were
skipped because runtime state could not be read; the Project's config is not
reported invalid. Every state write is flushed to
disk before it replaces the file, and the version it replaces stays beside it
as `state.json.bak`; the failure message points at that copy when it exists.
`rigd uninstall` refuses until the file is repaired, because it cannot verify
that Targets are stopped without it. Registered `repoPath` and `configPath`
values must be absolute; a hand-edited relative path is reported as a
malformed record rather than resolved against the daemon's working directory,
and a command that sends a relative path is refused as an invalid request
(`rig` resolves paths against your directory before sending).

The state file carries a format version (currently 10). This `rigd` also reads
versions 4 to 9 and saves them as version 10 on its next write; version 4, the
format before fixed Target names, is read with the names fixed, a failed
health check's output that a version before 9 recorded in Activity, before
Rig redacted it, is withheld, and backups a version before 10 recorded count
as older than every backup since. A file written by a newer `rigd`, or by one older than version 4, is
refused as `STATE_VERSION`, naming both versions, rather than loaded with fields
dropped or misread.
Keys this `rigd` does not know are kept through every read and write, so a
newer version's fields survive a temporary downgrade. A new value in a known
field does not: a `rigd` from before `rig forget` was recorded in Activity
refuses the state as `STATE_CORRUPT` once a `forgotten` entry is in it, and one
from before the dashboard's Environment tab does the same once an `updated`
entry (a secret edit) is. Upgrade `rigd` again, or delete the entries whose
`outcome` is `forgotten` or `updated` from `activity` in the state file. Restoring `state.json.bak`, as the error
suggests, helps only when recording the forget was the last write: that copy
has the Project already removed, just without the `forgotten` entry. After any
later write it holds the entry too. Services that take longer than about 4 s to stop
need `rig down` first; see `stop_timeout`.

`rig` waits for `rigd` to answer a lifecycle or deploy command however long
it takes; `rigd` owns every budget (`build_timeout`, a healthcheck's `start_period`, each
at most one day, and the fixed dependency-install budget). Every read
(`status`, `list`, `doctor`, `activity`, each `rig logs --follow` page after
the first and the rest) gives up after five seconds. Two reads wait ten
minutes: `rig dns`, which waits on the DNS provider, and the first page of
`rig logs`, which may read back through every kept log file (`logs.generations`)
to find its lines. A read that gives up reports
`rigd did not answer the doctor read within 5 s; it may be busy`, whether `rigd`
had yet to answer or was part-way through its answer. That is
distinct from `rigd is not reachable`: a slow daemon never turns `rig doctor`
into the offline host report. Reads are answered without queueing, so run
`rig activity` to see what `rigd` is doing, then retry. No other timeout ends
a lifecycle or deploy command's wait, and `rigd is not reachable` always means
`rig` could not connect: a timeout is never reported so. A connection that closes
part-way through an answer is `DAEMON_INTERRUPTED`
(`The connection to rigd closed before it finished answering ...`); a command
may have finished all the same, so `rig activity` says whether it did.
`rigd returned an invalid response` is only for a reply that arrived whole.

The control plane holds one contract for every caller, `rig` and the dashboard
alike. A request's body must be `application/json` (`UNSUPPORTED_MEDIA_TYPE`
otherwise), at most 1 MiB (`REQUEST_TOO_LARGE`), and uploaded whole within ten
seconds, however its bytes are spaced (`REQUEST_TIMEOUT`, and the connection is
closed). Only the upload has this deadline: a complete command then runs for as
long as its work takes. A body that is not JSON is `INVALID_REQUEST`. Every
refusal is one `{"error":{"code","message","hint"}}` document that echoes nothing
the request carried, and changes nothing.

`rigd` runs one mutation at a time per Target, and Projects are independent:
a slow build, start check or stop in one Project never delays `rig up`,
`rig deploy` or an automatic restart in another, and the Targets of one Project
(its working Target, stable Target and each Preview) run their operations side by
side. Only two operations on the same Target wait for each other, in the order
they arrived. Operations on the whole Project (`rename`, `repoint` and
`forget`) wait for every operation of that Project;
`rename`, `repoint` and `forget` refuse at once with `PROJECT_ACTIVE` while a
Target is running, mid-transition or still stopping, instead of waiting only to
refuse. A config edit from the website, and `rig init` of a Project already
registered, waits only for another edit, `init`, rename, repoint or forget of
the same Project, never for a Target. `rigd uninstall` refuses at
once with `TARGETS_RUNNING` while any operation runs. Resources the Targets share, such as ports chosen for `auto`, the
Preview limit, the route file and the state file, are taken only for the moment
each choice or write needs, never while a process is being stopped or built. A
deploy of a new Preview at the Preview limit also takes the Preview it is about
to replace, so that Preview's own commands wait until it is gone. See
[ADR 0007](adr/0007-per-target-operation-queue.md).

When a lifecycle or deploy command has gone two seconds without an answer and
`rigd` is holding it behind another operation on its Target, `rig` prints on
stderr what it is waiting for, and how many more operations are ahead of it.
Behind a stop it names the Service and when it is killed, as time left and local
time:

```text
Waiting: fletcher working is stopping (google-scheduler, killing in 18m at 04:31)
```

Behind anything else it names the operation and the local time it started. When
the command's own operation waits for a Service to exit for longer than about
two seconds (`rig down`, `rig restart`, a deploy replacing or rolling back the
Target, a Preview destroy), `rig` shows each Service it has stopped and the
countdown to the one it waits on. Every deadline is shown as local time as well
as time left, so a log read later still makes sense.

- On a terminal the lines update in place:

  ```text
  Stopping fletcher working
    web                 stopped
    google-scheduler    stopping · killing in 18m 42s (04:31:07)
    (Ctrl-C to leave it stopping in the background)
  ```

- Without a terminal (a pipe, CI, an agent) nothing is redrawn and there are no
  carriage returns. `rig` appends plain lines: one when the wait starts, one every
  five minutes, one when a minute is left, and one when it ends. The `Waiting:`
  line follows the same rule, plus a line whenever what it waits for changes.

  ```text
  google-scheduler stopping, killing in 25m (04:31:07)
  google-scheduler stopping, killing in 20m (04:31:07)
  google-scheduler stopped after 6m 18s
  ```

The command then keeps waiting for its own result.

While `rig` shows a Service stopping, Ctrl-C detaches at once: the stop carries
on in `rigd`, and `rig` exits 130 with
`Left google-scheduler stopping in the background (killing at 04:31). Run rig down working --kill to stop it now.`
`rig down --kill` and `rig restart --kill` skip each Service's `stop_timeout`:
SIGTERM, then SIGKILL after the 1.5 s kill wait. A `--kill` also cuts short a
stop already running on that Target, whichever command started it (including
one left in the background, or one the next `rigd` resumed at startup), and
any stop another command makes on that Target while the `--kill` command runs;
then it does its own stop. There is no `--force` alias.

Ctrl-C (or SIGTERM) before a lifecycle or deploy command is submitted cancels
it: `rig` exits 0 and no runtime change was requested. Ctrl-C during a read
such as `rig list` abandons the read before rigd answered: `rig` prints none of
the report, says `The read was interrupted before rigd answered; nothing was
printed.` (under `--json`, as an `error` document with code `CANCELLED` on
stdout), and exits 130, so an interrupted read is never taken for an empty
one. Ctrl-C during a `rig logs --follow` ends the follow with exit 0, as a
follow has no end of its own. Once a mutation is submitted the first Ctrl-C is acknowledged but not
honoured, because `rigd` finishes the mutation either way: `rig` prints
`rigd is still running up (operation <id>); it finishes in the background.
Press Ctrl-C again to detach.` on stderr and keeps waiting, and a mutation
that then completes renders its result as usual. A second Ctrl-C detaches:
`rig` exits 130, records `command.detached` in its diagnostic log, and names
`rig activity <id>` for the outcome. A third Ctrl-C ends the process with
status 130 without waiting for anything. Ctrl-C or EOF at an interactive
prompt (an `init` question, a Production confirmation) is
the same cancellation: exit 0, no message, no diagnostic record. Answering no
to a confirmation is an explicit decision and is reported as `The operation
was cancelled.` with exit 1.

While a deploy is running, `rig status` and `rig doctor` report the Target
as `deploy in progress (operation <id>)` and show whatever is observed at that
moment. The "unresolved deployment transition; run down" warning is reserved
for a transition that no live operation owns, such as one interrupted by a
daemon crash.

Until `rig down` settles such a transition, `rigd` starts, restarts and
health-checks none of that Target's Services, and its paths stay as they were.
Each second it does one thing: it looks at the Services behind the paths still
live, under both the plan the deploy was moving to and the one it was moving
from, and withholds the paths of those seen stopped, so they answer 503 instead
of reaching a port any program may bind. A Service whose state cannot be
established keeps its paths and is looked at again; the diagnostic log records
`routes-unchecked`, naming it, and `routes-checked` once none is left. A proxy
that refuses is reported by `rig doctor` and tried again. This holds after a Mac
restart too, and whatever the Target is meant to do. A Target with no live paths
is not looked at.

Status shares one two-second budget across concurrent observations. Services
without a healthcheck are running, not healthy; uncertain observations
are unknown. A Service with a healthcheck shows the result of `rigd`'s last
check of it, and status runs no check for it (see
[Health checks](#health-checks)): `web  healthy · checked 12s ago`, or
`api  unhealthy 3/3 · HTTP 503 · restarted 1 time` with what Rig does about it
under Failures. Until its first check answers it is `running`. Configured-only Components are configured, Tool-only Targets
can be ready, and partial runtime capability is degraded. Every Component
counts toward the Target state: a missing database or executable beside a
healthy process is degraded, not healthy. A Target whose processes all run but
at least one fails its health check is unhealthy, which is distinct from failed
(a process that exited or was never found). Processes decide whether a Target
is live at all: a Target whose processes are all stopped is stopped whatever
the state of its data. While an operation is waiting for a Target's Services to
exit (`rig down`, the stop half of `rig restart`, a deploy replacing or rolling
back the Target, the stop of a failed start, a Preview destroy, or the daemon
re-stopping it at startup), the Target is `stopping`, whatever its processes
show at that moment, and the Service being waited on reads
`stopping · killing in 18m (04:31)`. A Service that needed SIGKILL to stop
reads `stopped` with `Stopped after timeout (SIGKILL): it did not exit within its
stop_timeout.` (or `Killed by --kill (SIGKILL)`) until it starts again, and the
operation's Activity record says the same, so you can tell the grace was too
short. A deployed Target's line shows the
Branch and the short Commit it serves (`stable  healthy  main@abc1234`); the
working Target shows `working copy` there instead. Each hostname is shown
beside the Service its `/` reaches (`api  healthy  :4200  api.melody.b-relay.com`),
and `rig status --json` lists them all in a Target's `hostnames`, its domain
first, then each Service domain. Recorded routes stay
visible when stopped, and show `unpublished` when no Host Caddyfile loads Rig's
route file (see Setup). Doctor owns current-config drift and failed checks; it
does not repair or deploy configuration implicitly.

`rig activity` displays final daemon Operations separately from Target output.
It includes daemon administration and terminal crash evidence; two `rigd
install` runs that overlap both record their outcome, because an
administration waits (about five seconds) for a live writer to release the
activity journal before warning that its record was lost. rigd keeps the
most recent 1000 Operations in its state; older ones remain in the diagnostic
log until its retention expires. `rig activity` lists the Project of the
directory it runs in (`--project` names another, and `--all` lists every
Project's with rigd's own administration), newest last, 20 records unless
`--lines` asks for up to 10000. `--target`, `--action`, `--outcome`, `--since`
and `--until` narrow it, and rigd filters before it answers. When records are
left out, stderr says how many (`showing 20 of 340 records; --lines or --until
to see more`). `--json` prints one record per line (JSON Lines). A request rigd refuses before an Operation
begins (an unregistered Project, a missing Target, a deploy aimed at working, an
init without a directory) is a usage mistake and is not listed; a refusal after
the attempt began (a failed preflight, an unresolved transition) is listed as
failed. Each line ends with the record's Operation id and is followed by its
message: the error code for a failed Operation, or `web exited with code 137.`
for a crash. A record about one Service or Job (a crash, an automatic or
health restart, a job run, skip or restore) names it as `component`
(`{ "kind": "service", "name": "web" }`) in `rig activity --json`. A failure that prints `Operation: <id>` can be looked up with
`rig activity <id>` (a unique prefix of the id also works, and it is looked up
on the whole Host unless `--project` narrows it), which shows only
that record or reports that none was recorded, as happens when the request
never reached rigd. A failure the user can correct (a bad argument, a config
problem, a missing branch or directory, a reserved port, a Component that
never became ready, an unreachable or mismatched daemon) prints only its
message and hint; the `Operation:` and `Details:` lines, and the
`operationId`/`diagnosticPath` fields under `--json`, mark an internal fault.
The Operation id is assigned before any interactive prompt, so a fault while
`rig init` or `rig up` is still gathering answers prints both lines together.
Config validation hints name the field and the rule in plain words
(`Fix name: must start with a letter or digit and contain only letters,
digits, '_' or '-'.`, `Fix config: has no field named "bogusField".`), and
rig checks `--project` and `--deployment` before sending a request, so a
name rigd would reject is named at the terminal instead of being reported
as a version mismatch. Diagnostics live
in separate `logs/rig/rig.jsonl` and `logs/rigd/rigd.jsonl` files beneath the Rig
root, with daily rotation and 14-day retention by default. That retention does
not delete Target logs (which are size-bounded instead, see Logs), activity,
or Persistent storage. A record cut short by
a killed writer never glues onto the next one (the next record starts on its
own line) and never disables rotation: the segment's day comes from its first
complete record, or from the file's creation time when none can be read.
`rigd.jsonl` also holds what the control plane refused or failed to serve, which
never reaches an Operation: a `transport.refused` or `transport.failed` entry with
its `route` (`health`, `command`, `config`, `env` or `other`), `status`, `code`,
`durationMs` and, for a failure, the `cause`'s class of error. It never holds a
credential, a URL, a header or a body. A repeated refusal is one entry a minute
per route, status and code, and the next says how many it stands for (`repeated`),
so a flood cannot grow the log; a count still open when `rigd` stops is lost.
Daemon administration
activity is written under a lock (see the startup lock above) that records the
writer's pid and start time; a writer that died holds it no longer. When activity
cannot be recorded, the warning names the journal or lock file to inspect, and
the administration outcome itself is unchanged.

## Config

Project config is committed and owns portable Project intent:

- Project identity
- Production branch
- Target names
- Services and Tools: commands, ports, healthchecks, builds, environment
- the hostname and the `proxy` routes, and each Service's own hostname

Host config (`<RIG_ROOT>/config.yaml`, every key optional) owns machine
capability:

- `deploy.production_branch`: the Production branch of Projects that set none
  (default `main`)
- `deploy.previews.max` (default 25) and `deploy.previews.replace_policy`
  (default `oldest`): the Preview limit and what happens at it (see Deploy)
- `proxy`: Rig's own Caddy, with its binary, ports, certificates and the
  directives every site gets (see Setup)
- `providers.caddy`: the route file, the Host Caddyfile, `extra_config`, and the
  reload mode, for a Caddy Rig does not run (retiring; see Setup)
- `daemon.start` (default `login`): `boot` runs `rigd` and Rig's Caddy as
  system jobs from boot (see Setup)
- `diagnostics.retention_days` (default 14) and `diagnostics.level`
- `logs.max_bytes` (default 64 MiB) and `logs.generations` (default 1): the
  size at which a Target log file is rotated and how many rotated files are
  kept (see Logs)
- `monitor.detail_hours` (default 24) and `monitor.retention_days` (default 7):
  how long `rigd` keeps every 1-second CPU and memory sample, and how long it
  keeps the per-minute history behind week-long charts (see Monitor)
- `dashboard.port` (default 4280): where `rigd` serves the dashboard that comes
  with Rig, at `http://127.0.0.1:<port>`; `dashboard: false` turns it off.
  `dashboard.domain` publishes it through Rig's own Caddy at that hostname, and
  `dashboard.trusted_clients`, when not empty, limits who may reach it there and
  sign in to this Mac and those addresses; empty, any address may. Every
  browser signs in with the access key. A change applies when `rigd` next starts (`rigd install`)

Rig no longer sends alerts. An `alerts` section an earlier Rig read is ignored,
so `rigd` still starts, and `rig doctor` asks you to delete it.

Editors can check and complete both files from JSON Schemas generated from
the same validation Rig runs: [`schemas/rig.schema.json`](../schemas/rig.schema.json)
for `rig.yaml` and
[`schemas/host-config.schema.json`](../schemas/host-config.schema.json) for the
Host `config.yaml`. Make this comment the first line of the file:

```yaml
# yaml-language-server: $schema=https://raw.githubusercontent.com/b-relay/rig/main/schemas/rig.schema.json
```

For the Host config, use `host-config.schema.json` in the same address. Inside
this repository a relative path such as `../../schemas/rig.schema.json` works
too, as in `docs/examples`. `rig init` writes the line into the `rig.yaml` it
scaffolds. The line is an ordinary YAML comment, so Rig ignores it. With it, an
editor running
[yaml-language-server](https://github.com/redhat-developer/yaml-language-server)
(the Red Hat YAML extension in VS Code, or the same server in Neovim, Zed,
Helix and others) offers field names and the allowed values of settings such
as `restart`, flags unknown keys, and shows each field's
documentation on hover, including its default and, for a field that takes
`${...}` references, the references valid there. An editor cannot complete
inside a string, so the reference list is hover text. The schema covers field
shapes only; rules that span fields (a declared port behind each `proxy`
value, dependency cycles, reference resolution, a Service with exactly one
port behind `${port}`) are still reported by
`rig config` and `rig doctor`. Contributors regenerate the files with
`bun run schema` after changing `src/config/project-fields.ts` or
`src/config/host-schema.ts`; a test fails until
they match.

A small `rig.yaml` with two Services, a Tool, and a route. Its keys use Docker
Compose's names where the meaning matches (`command`, `environment`,
`env_file`, `working_dir`, `depends_on`, `ports`, `restart`, `build`,
`healthcheck`), so it reads like a Compose file and moves to one easily:

```yaml
name: pantry
domain: pantry.test

environment:
  LOG_FORMAT: json

services:
  api:
    command: bun run src/api.ts
    ports: { http: auto }
    environment:
      HOST: 127.0.0.1
      PORT: ${port}
      DATA_DIR: ${rig.data}
    healthcheck:
      test: http://127.0.0.1:${port}/health
      on_failure: restart
  web:
    working_dir: web
    command: bun run server.ts --port ${port}
    ports: { http: 3000 }
    environment:
      API_URL: http://127.0.0.1:${services.api.port}
    healthcheck:
      test: http://127.0.0.1:${port}/
      start_period: 1m
    depends_on: [api]

tools:
  pantryctl:
    build: bun build --compile src/cli.ts --outfile .rig-build/pantryctl
    build_timeout: 5m
    bin: .rig-build/pantryctl

# Two Services declare ports, so proxy names the one that serves the hostname.
proxy:
  /: web

targets:
  working:
    environment: { LOG_FORMAT: pretty }
  stable: true
  preview:
    domain: ${rig.target}.preview.pantry.test
```

Top-level fields: `name` (required Project identity), `description`,
`production_branch`, `domain`, `build`, `build_timeout`, `environment`,
`env_file`, `services`, `tools`, `jobs`, `proxy`, and `targets`. A Project
needs at least one Service, Tool or job; a Tool cannot share a Service's name,
nor a job a Service's or a Tool's. Service, Tool and job names use lowercase
letters, digits, and `-`. Unknown keys are
rejected with their field path. A few keys earlier Rig versions read are
refused with what to do instead: a top-level `format` line (`Fix format: was
removed because Rig reads one rig.yaml format; delete this line.`), a
Service's `ready` (``Fix services.web.ready: `ready` is now
`healthcheck.test`; move it there.``) and `ready_timeout` (now
`healthcheck.start_period`), the older `health` block (now `healthcheck`, with
`check` as `test`, `start_timeout` as `start_period` and `failures` as
`retries`), and `supervisor`; so is a Target's `name` under `targets` (`Fix
targets.working.name: Target names are fixed (working, stable, preview); delete
this line.`). Rig's own names for two Compose settings were renamed
([ADR 0011](adr/0011-compose-key-names.md)), and the old keys are refused with
the new name wherever they appear, Target patches included: a Service's `run`
is `command` (``Fix services.web.run: `run` is now `command`; rename this
key.``), and `env` is `environment` at the top level, in a Service and in a
patch. A reference through the old name, such as `${env.NAME}` or
`${services.db.env.PGHOST}`, is refused with its new path
(`${environment.NAME}`, `${services.db.environment.PGHOST}`).

A Service is a long-running process Rig starts and supervises. Its fields:

- `command` (required): the foreground shell command, run under `/bin/sh -c`
  in the Service's `working_dir`.
- `working_dir`: the directory the Service's `command`, its `build` and a
  healthcheck command run in, relative to the workspace, such as `apps/web`
  (default: the workspace root). It cannot leave the workspace: an absolute
  path, `~`, a `..` segment or a reference is refused when the config is
  parsed. A role patch may change it. Relative `env_file` paths and
  `${rig.workspace}` still mean the workspace root, not `working_dir`. A
  Service whose `working_dir` does not exist fails to start as
  `PROCESS_START`, naming the directory.
- `ports`: named local TCP ports. `auto` lets Rig choose a free port and keep
  it for the Target; a number from 1 to 65535 pins it. Previews always use
  chosen ports, so a pin applies to the working and stable Targets only. In
  the Service's own settings `${port}` is its port when it declares exactly
  one, and `${ports.<name>}` any of them (see "References").
- `healthcheck`: Docker Compose's health check. Its first passing check is
  the start gate, `rigd` repeats it while the Service runs, and with
  `on_failure: restart` an unhealthy Service is restarted. Without one, start
  waits for every declared port to accept a connection and nothing is checked
  afterwards. See [Health checks](#health-checks).
- `stop_timeout`: how long the Service may take to exit after its stop signal
  (SIGTERM) before Rig ends it with SIGKILL, from `1s` to `1h` (default `10s`).
  It is the time after the signal, not a total. Every stop honours it: `rig
down`, `rig restart`, a deploy that replaces or rolls back the Target, a
  Preview destroy, the stop of a failed start (a Service whose capture
  wrapper never confirmed it started included: the start fails only once
  that Service has stopped), and `rigd` re-stopping a Target
  at startup. A role patch may set it (`targets.stable.services.worker.stop_timeout`).
  Rig waits for SIGKILL's kill wait (1.5 s) on top. A Service that exits within
  its grace is a requested stop; one that needs SIGKILL is recorded as
  `stopped after timeout (SIGKILL)`. `rig down --kill` skips the grace.

  **Changed default.** Until this setting existed every Service had 1.5 s. It is
  now 10 s, so a Service that ignores SIGTERM takes about 10 s to `rig down`
  instead of about 1.5 s. Set `stop_timeout: 2s` to keep a short stop.

  **Downgrading.** A `rigd` from before
  `stop_timeout` kills a Service's capture wrapper about 4 s after its stop
  signal, whatever grace the wrapper was started with, and does not signal the
  application behind it. An application still inside a longer grace then keeps
  running, and holding its ports, after its wrapper is gone. Run `rig down` on
  Targets whose Services take longer than about 4 s to stop before a temporary
  downgrade, or end such a process by hand afterwards.

- `depends_on`: Services that must be running and have passed their start
  check (their healthcheck, or their ports) before this one starts. Unknown names and cycles are rejected when the config is parsed.
- `environment` and `env_file`: see below.
- `restart`: `always` (default), `on-failure`, or `no`; see "Automatic
  restart".
- `build` and `build_timeout`: the Service's own build unit; see
  "Environment, builds, and startup".
- `watch`: which checkout files a deploy compares to decide whether the
  Service restarts; see "Which Services a deploy restarts". It only decides
  what a deploy restarts: it is not live sync, and nothing watches files while
  the Service runs. Each entry is a tracked file, a directory (everything under
  it) or a glob, relative to the workspace root as `env_file` paths are; `*`
  matches within one directory and `**` across directories. Absolute paths,
  `~`, `..`, references and a leading `:` are refused. Leave it out to compare
  the whole checkout; `[]` says the Service reads nothing from the checkout. A
  role patch may set it. Entries are case-sensitive, and a deploy warns about
  an entry that matches no tracked file at its Commit, since a mistyped path
  would let a later deploy keep the Service running on a file that changed.

A Tool is an executable the Project makes available on the Host rather than a
process Rig keeps running. `bin` (required) is the executable's path relative
to the workspace; `build` is an optional shell command that produces it, and
`build_timeout` bounds that build.

An executable `bin`, anything but the source files below, is copied byte for
byte into `<RIG_ROOT>/bin` (as `<tool>` or `<tool>-<target name>`; see
"Environment, builds, and startup") and runs from there, not from the
workspace. It must therefore be self-contained, like a compiled binary, or
must itself name the checkout it needs. A shell script that finds its checkout
with `dirname "$0"` gets `<RIG_ROOT>/bin` instead, which holds none of the
checkout's files.

A `bin` that is a source file (`.ts`, `.tsx`, `.js`, `.jsx`, `.mjs`, or
`.cjs`) is not copied. Rig publishes a two-line shim,
`exec <bun> <workspace>/<bin> "$@"`, which runs the file in place, so its
relative imports resolve, and passes its arguments through. `<bun>` is the bun
that `rigd install` recorded in `<RIG_ROOT>/daemon/install.json`. A `rigd` run
from source records the bun running it. The compiled `rigd` (the output of
`bun run build`) is not bun, so it records the first `bun` on the `PATH` of
the shell that ran `rigd install`. Either way Rig prefers the `PATH` entry
that resolves to that bun over a versioned Cellar path, so a package upgrade
does not strand it. Rig never looks bun up when the Tool runs.

When `rigd install` finds no bun it still installs, since built Tools and
Services do not need one, and warns that source-file Tools will fail. Publishing
such a Tool without a recorded bun, or with a recorded one that is gone, fails
as `BUN_NOT_FOUND` and publishes nothing; an earlier shim stays as it was. With
no recorded bun, every `rig up`, `rig restart`, or deploy of a Target with a
source-file Tool fails this way when it reaches that Tool, even while its
earlier shim still runs. A stable Target or Preview whose Project installs its
dependencies with bun fails before that, as `DEPENDENCIES_FAILED`, when bun is
not on the `PATH` that `rigd install` recorded. A shim
already published with a bun that has since been removed is not republished,
so `rig status` still shows it `installed`; `rig doctor` reports the missing
bun as `tool-bun`. Install bun, or fix `PATH`, and run `rigd install` again. A
different bun counts as a changed installation, so the daemon is replaced, and
the next `rig up` or deploy republishes each shim with the new bun. Until then,
and once after upgrading from a Rig that did not record bun, `rig status` and
`rig doctor` show those Tools as `unknown`; `rig up <target>` republishes them.
When `rigd install` adopts a running daemon, it cannot know which bun that
daemon read, so it records none and warns; run `rigd install` again to restart
the daemon with the current bun.

Durations are a positive whole number with a unit of `s`, `m`, or `h`, such as
`30s`, `10m`, or `1h`, up to one day.

`domain` is the hostname the stable Target serves, and `proxy` maps a path
prefix to the Service that serves it: a Service name, such as `/api: api`,
means that Service's only port, and `${services.api.ports.admin}` (or
`${services.api.port}`) names a port explicitly. `/` is required when `proxy`
is present. Without `proxy`, a Target with a hostname routes `/` to the one
Service that declares ports, when that Service declares exactly one, so a
single-Service Project needs no `proxy` line. A Target that is on and has a
hostname, but neither a `proxy` nor that one Service, is refused when the
config is parsed with what to add, such as `add proxy: { /: web }`.
A prefix matches at a slash boundary (`/api` serves `/api` and `/api/users`,
not `/apix`), the longest matching prefix wins, and the upstream receives the
path unchanged. Wildcards are not prefixes, and two prefixes that differ only
by a trailing slash (`/api` and `/api/`) are one path and are refused. Upstreams are reached at
`127.0.0.1:<port>`, so a routed port must listen on IPv4 loopback.
While a routed Service is being started, by `up` or automatically, its paths
answer `503` until it is verified; the other paths of the Target keep their
upstreams. A replacement that fails verification is stopped and its paths stay
at `503`, also while other Services of the Target start or recover: a path is
released only when its own Service is next verified, by an automatic retry or
by `rig up` or `rig restart`. If the route cannot be withdrawn, the start is
not attempted. Stopping works the same way: `rig down`, `rig restart`, a
deploy, turning a Target off, stopping a Preview and a health restart withhold
the paths of the Services they stop before any of those Services stops, so those
paths answer `503`, and a program that later takes a freed port never receives
their requests. A deploy that starts its new version and `rig restart` expect the
site back, so they first stop the Services at the end of the plan that no path
needs, with every path still serving: each has no path, depends on no Service
with a path, and has only such Services after it. A slow worker listed last then
costs no `503` while it stops; a Service the site needs belongs above the last
routed Service, or in a `depends_on`. `rig down`, `deploy --no-up` and every other
stop withhold before their first stop, since nothing replaces what they stop.
Starting works the other way round: `rig up`, `rig restart`, a deploy and the
start after a Mac restart publish every path, all in one change, as soon as the
Services before those at the end of the plan have passed their start checks, and
start those last ones with the site up. From then on, a failed start check of
one of them fails the start after it served, and so does a Service the start
started that is seen stopped before the start is over, or before a deploy's
commit is decided: the start's paths are withheld again, and a deploy restores
the previous Deployment, a second short `503` after the new version answered.
One seen stopped after the commit is decided only has its paths withheld, and
restart policy takes over once the deploy is over. A Service the site needs
without a `depends_on` that is listed below the last routed Service is missing
while those last ones start: move it up, or declare it.
From the first stop of a deploy that starts, or of a `rig restart`, and from the
beginning of every other start, until it releases the Target, `rigd` looks at the
Services behind the paths still live once a second: one seen stopped has its
paths withheld, and the diagnostic log records `routes-withheld`; one whose
state cannot be established keeps them until the next look. When Rig's Caddy cannot be made to
withhold them, no Service with a path is stopped (`ROUTE_WITHHOLD`), and the
diagnostic log records `routes-withhold-failed` when a look is what asked. A
failed start or deploy that rolls back brings the earlier
route back with every path of a Service that is not running withheld. A
Service a deploy keeps running keeps its paths throughout, and a path a deploy
gives it, on a port it already serves, follows that port; a port it was not
serving before is published once its process is found listening there on
`127.0.0.1`. A stopped Target's paths reach its Services again only once a start
verifies them. A Service that exits on its own has its paths withheld by the
next supervision pass (within about a second) before its exit is recorded, so
they answer `503` until a restart, automatic or `rig up`, verifies it again;
while Rig's Caddy cannot be made to withhold them, the exit is not recorded or
acted on, and `rig doctor` says so (`rigd/monitor`).
A Preview serves the domain with a dash and its name after the first label:
`pantry2.dev.b-relay.com` gives `pantry2-feat-x-1a2b3c4d.dev.b-relay.com` for
the Preview `feat-x-1a2b3c4d`, a sibling of the domain rather than a subdomain
of it. `targets.preview.domain` replaces that default, with `${rig.target}`
replaced by the Preview's name. DNS allows at most 63 characters in one label;
a Preview whose hostname would have a longer label is refused when it is planned
(`hostname_label_too_long`), and nothing is cut short: deploy from a shorter
Branch name, give the Preview a shorter `--deployment` name, or set
`targets.preview.domain` to a pattern such as
`${rig.target}.preview.example.com`. The working Target has no route
unless `targets.working.domain` is set. A Target with no resolved hostname
gets no route. A Tool-only Project needs neither a hostname nor a `proxy`.

A Service may also serve a hostname of its own with `domain` under the
Service ([ADR 0015](adr/0015-service-domains.md)). Every path of that
hostname reaches the Service's only port; a Service with several ports names
one with `domain: { host: <hostname>, port: <port name> }`:

```yaml
domain: melody.b-relay.com
proxy: { /: web }
services:
  web:
    command: ./web --port ${port}
    ports: { http: auto }
  api:
    command: ./api --port ${ports.http} --admin-port ${ports.admin}
    ports: { http: auto, admin: auto }
    domain: { host: api.melody.b-relay.com, port: http }
targets: { working: true, stable: true, preview: true }
```

A Service domain follows the same rules as `domain`: one hostname,
`${rig.target}` its only reference, the same per-Target rule. The stable
Target serves it as written, a Preview the flat form
(`api-feat-x-1a2b3c4d.melody.b-relay.com`), and the working Target only what
`targets.working.services.api.domain` sets. A role patch's
`services.<name>.domain` replaces it for that role; `{ host: ... }` in a patch
keeps the inherited `port`, and a plain hostname drops it. A Service domain
needs neither `proxy` nor a Project `domain`, and it does not change the
default `/` rule above. Every hostname of one Target must differ, the Project
domain included; a repeat is refused when rig.yaml is read, or, when it only
appears once `${rig.target}` is replaced, when the Target is planned
(`duplicate_hostname`). All the hostnames of a Target are published and
withdrawn together, and while a Service is being started every path of its
own hostname answers `503` as its `proxy` paths do. `rig status`, `rig doctor`
and the dashboard list every hostname.

The Production branch is `production_branch`, else the Host config's
`deploy.production_branch`, else `main`.

### Target switches and settings patches

`targets` has three fixed keys, one per Target: `working`, `stable`, and
`preview`. Each is `true` or a settings map to turn that Target on, and `false`
or absent to keep it off; without a `targets` key every Target is off (see
"Which Targets are on"). The names are fixed, so a role takes no `name`.

A map under a role is a settings patch applied over the top-level settings for
Targets of that role; `true` patches nothing. A patch may set `domain`,
`build`, `build_timeout`, `environment`, `env_file`, `proxy`, and fields of
existing entries under `services.<name>` and `tools.<name>`. Maps merge per
key: a patch that sets `environment.LOG_FORMAT` keeps every other shared
`environment` key, and a patch under `services.api` leaves the Service's other
fields alone. Lists (such as `depends_on`) and scalars (such as `command` or a
port) replace the shared value. `build: false`, in a patch's top level or
under one of its Services, turns that inherited build off for the role, for
example to run a dev server in the working Target with no build:

```yaml
targets:
  working:
    services:
      web:
        build: false
        command: bun run dev --port ${port}
```

At the top level, where leaving `build` out already means no build,
`build: false` is refused. A patch cannot add a Service or Tool that the top level does not
declare, remove or null one out, set `production_branch`, `description` or
`role`, contain `targets`, or pin a port under `targets.preview`. The patched result
for each role is validated when the config is parsed, so a broken dependency
or a port pinned twice is reported under `targets.<role>`.

### Supervision

`rigd` supervises every Service: it runs each one under its capture wrapper
as its own child, and never starts a Service again by itself; see "Automatic
restart". Every wait of a stop follows from the Service's `stop_timeout`, so
`rigd` never kills the capture wrapper before its application's grace can
finish. The wrapper gives the application its grace, then SIGKILL and a 1.5 s
kill wait; `rigd` waits for the wrapper that long plus 2 s headroom before it
would kill the wrapper.

**Removed `supervisor` setting.** Rig once let a Project choose
`supervisor: launchd`, one launchd agent per Service. That setting is gone,
and a `rig.yaml` that still sets `supervisor`, at the top level or in a role
patch, is refused with a hint to delete the line. The new `rigd` neither sees
nor stops a Service that launchd runs, so stop each Target running under
launchd with the old Rig (`rig down <target>`) before you upgrade. After the
upgrade, delete the `supervisor` line and start the Target again with
`rig up <target>`. Its recorded plan is read as `rigd`'s, so `rig up`,
`rig restart` and `rig down` work and the plan is not config drift. For a
stable Target or Preview, commit the edited `rig.yaml` and deploy it too:
`rig doctor` checks the deployed revision's file.

### Automatic restart

`rigd` decides whether a Service that ended is started again; a supervisor
only starts it once and records how it ended. `restart` selects the policy:

| The Service                                                | `always`                   | `on-failure`  | `no`          |
| ---------------------------------------------------------- | -------------------------- | ------------- | ------------- |
| exited with code 0                                         | started again              | stays stopped | stays stopped |
| exited non-zero, or was ended by a signal Rig did not send | started again              | started again | stays stopped |
| is gone and nothing recorded how it ended                  | started again, more slowly | stays stopped | stays stopped |
| was stopped by `rig down` or `rig restart`                 | stays stopped              | stays stopped | stays stopped |

Each start is named, and an exit only counts when its record names the start
Rig last made. Every Service runs under a small capture wrapper (`rigd
capture`) that records how its process ended. When that record is missing,
for example because one signal ended the wrapper together with its process,
Rig reads the wrapper's own exit as `rigd` saw it instead. A wrapper that is
asked to stop by a signal stops its process first and then ends by that same
signal, so a signal found there is how the process ended. It counts as a known
exit, and Activity names where it came from ("web was ended by SIGTERM (from
rigd's record of its capture wrapper)"; an exit recorded under the removed
`launchd` supervisor says "from launchd's record of its job"). A
wrapper's exit code 0 is not counted, because a wrapper from an older `rigd`
also exits 0 after an outside SIGTERM. If the wrapper is gone but the process
it ran is still running on its own, the Service is reported `unknown`. Rig
neither signals that process nor starts another beside it; end it yourself,
then run `rig up`. A process only begins once Rig has recorded it: if the
wrapper (or `rigd`) is killed while it is starting a process, that process
never runs, so the start fails and a retry never runs a second copy beside one
Rig cannot see.

#### Old capture wrappers

A wrapper keeps the code it started with for as long as its Service runs. An
upgrade of Rig leaves Services running, and a deploy keeps the ones it did not
change, so a Service can run for weeks under an earlier release's wrapper. Each
wrapper says the revision of its code when it starts. `rigd` calls it old when
that revision is lower than its own, or when a running wrapper says none, as
those of Rig 1.2.0 and earlier do. Most releases leave the revision as it is, so most
upgrades make no wrapper old. A newer wrapper, left by a rollback, is not
reported, and neither is one whose status cannot be read.

An old wrapper is advice, not a failure. Its Service runs normally, and doctor's
result and exit code stay the same:

- `rig status` says so under each such Service (`oldWrapper` with `--json`).
- `rig doctor` lists every one on the Host, whichever Project is selected, or
  none, with the command that restarts each Target. `rig doctor --json` has the
  list as `oldWrappers`.
- `rigd install` ends with the same list when it started or replaced `rigd`,
  which includes the `rigd install` that `rigd upgrade` runs.

```text
Old capture wrappers
These Services run normally, but the wrapper that records their output still runs an older rigd's code.
Restart a Target to replace its wrappers. That restarts every Service of the Target.
  pantry
    stable: web, api
      rig restart stable --project pantry
```

Nothing is restarted for you. Job runs use wrappers too, but end by themselves,
so they are not listed. Nor is a Target whose deploy is under way or unresolved,
or whose Preview destroy is unfinished, since `rig restart` is refused until
that is done. After a rollback to Rig 1.2.0 or earlier nothing is listed, because
those releases do not check.

A Service that is gone with no record anywhere (it ended while no `rigd` held
its wrapper, or nothing could be written or read) has `exit: unknown`. Under
`on-failure` and `no` it is reported `failed` and is never started again
automatically: run `rig up`. Under `always` it is started again, but only
once the supervisor shows that nothing of the old start still runs and none of
its ports accepts connections. While a port is still held, the attempt waits
and spends nothing. These retries have their own slower budget: three
attempts within any 10 minutes, 5 seconds, 1 minute and 5 minutes after the
exit. Activity and status say it was an unknown exit that was restarted.
`rig status` tells the cases apart in a stopped Service's `exit` field
(`clean`, `failed`, `requested`, `unknown`) and its reason, and Activity
records each exit and each automatic restart.

A Service gets five automatic attempts after known exits within any 60
seconds, the first 100 ms after the exit and each further one after twice the
previous delay. An attempt that fails to start spends an attempt. An attempt
refused because a Service it depends on is not running does not: the Service
waits, and `rig status` shows what it is waiting for. It starts in the pass in
which its dependency is running again. An attempt whose end nobody saw (the
supervisor could not start it, or its process was gone without a record
before it was ready) is an unknown exit like any other. A Service that used
all the attempts of either budget stays stopped, and stays so across `rigd`
restarts, until `rig up`, `rig restart`, or a new deployment starts it, which
also resets both counts. An `up` that finds a Service already running changes
nothing about it. `rig down` cancels any scheduled attempt. Siblings are
independent: one Service staying stopped never stops or restarts another, and
a Service that survived a `rigd` restart is adopted, not started twice.

Nothing is started again while `rigd` itself is down; the first pass of the
next daemon applies the same rules to what it finds. Every start, automatic
or not, reads the env files fresh.

These delays and windows, like a `stop_timeout`, a healthcheck's `interval`
and its restart back-off, and a job's `timeout`, are elapsed time: correcting
the Mac's clock, forwards or back, never shortens or lengthens one, and time
the Mac sleeps does not count, so a wait resumes after sleep where it was.
Across a `rigd` restart only the clock can tell how much time passed, so the
next `rigd` measures a wait by the wall-clock age of the time recorded for it
(which counts time asleep), and counts a recorded time that the clock, set
back meanwhile, puts in the future as now: the wait is never longer than it
was meant to be. A clock moved forward while `rigd` was down can shorten it,
and can age earlier attempts out of their budget's window.

#### After the Mac restarts or you log in again

A restart of the Mac ends every Service; logging out and in again ends those
of the old login session. Nothing brings a Service back by itself, but
`rigd` itself comes back as a LaunchAgent. At each start, `rigd` compares the Host's boot
(`kern.bootsessionuuid`, new at every boot) and your GUI login session (the
audit session of launchd's `gui/<uid>` domain, new at every login) with the
ones it recorded last time:

- **stable Targets meant to run** are started again the way `rig up` starts
  them: every Service in dependency order, whatever its `restart` policy, with
  fresh automatic-restart budgets. Activity records one `host-restart` entry
  ("The Mac restarted …" or "You logged out and in again …") and one `up` entry
  per stable Target. `rig status` says each Service was started again by
  `rigd` ("restarted after reboot" or "restarted after login"). A stable Target
  that fails to start is reported `failed` (every Service the start left stopped
  is, and none is retried automatically), stays meant to run, and waits for
  `rig up`. The paths of those Services answer 503 instead of reaching their
  ports until then, and while they cannot be withheld (the proxy does not answer
  yet) `rigd` tries again every second before it records the failure.
- **The working Target and Previews** stay stopped, even under
  `restart: always`. `rig status` reports their Services `stopped`, with
  `exit: unknown` and a reason that says they stopped when the Mac restarted
  (or when you logged out). Run `rig up` to start them. Until that start, no
  unknown exit of that Target is retried automatically, and the paths of those
  Services answer 503 instead of reaching their ports; after it, the usual
  rules apply again. While such a path cannot be withheld (the proxy does not
  answer yet), `rigd` tries again every second and nothing of that Target
  starts. A Service that survived a logout is left running, and
  one whose earlier exit had already left it stopped (a clean exit under
  `on-failure`, say) keeps that status.
- Targets meant to be stopped stay stopped.
- A Target with a deploy that was interrupted starts nothing until `rig down`
  settles it. The paths of its Services seen stopped are withheld (see
  [Status, List, Doctor](#status-list-doctor)).

On stable, working and Preview Targets alike, a Service `rigd` could not see
either running or stopped as it acts on the restart (its state is unknown, or the
check does not answer) may have survived a logout. It counts as not running, but
its paths stay published until a later pass, every second, sees it stopped and
withholds them, or sees it running and leaves them. The diagnostic log records
`routes-unchecked`, naming those Services, and `routes-checked` once none is left.

A plain `rigd` restart in the same boot and login session detects nothing and
follows the rules above. A `rigd` run as a detached process under `RIG_ROOT`
(not as a launchd job in your login) and its Services outlive a logout and
login, so for it only a new boot is a Host restart; a new login is not. So does the first start of a `rigd` that had recorded
no session yet. A new boot is detected only when both boots could be read, and
a new login only when both login sessions could be (there is none to read
without a GUI login, over SSH only, say). A start that finds no restart but
could not read part of the session keeps the earlier record, so a reboot it
could not see yet is found at the next start. After a restart, a field the
read missed is kept from what was known before, except that a reboot ends
every login session, so no login is kept across one. `rigd` records the session only
once it has acted on the restart for every Target, so a daemon that stops or
is asked to stop halfway keeps it pending: the next start finishes it (even if
it can read nothing of the session) without recording it in Activity a second
time and without starting (or retrying) a stable Target it already started, or
failed to start, for that restart. A restart whose Activity entry could not be
written yet is recorded by the start that finishes it. Only a session that changed since the
pending restart was found, such as a logout and login after it, is a new
restart; a pending restart whose entry was never written still gets its entry,
ahead of the new one's, marked as recorded late.

When a stable Target's start fails and its failure cannot be recorded (a full
disk, say), each later pass of the same `rigd` records it again, and does not
supervise that Target meanwhile. A command you run on the Target records the
failure first, and is refused with `STATE_WRITE` while it cannot be. If `rigd`
stops before that write succeeds, the next start finds the Target not settled
for the restart and without the start's Activity entry, and starts it once
more, even though the Service whose start failed may already read `failed`.
Likewise, if none of the writes that record the restart succeeded before
`rigd` stopped (its own entry, and every Target's note that it acted on it),
nothing records that restart: after a second reboot the Host shows only the new
boot, so the next start sees one restart and writes one entry.

Nothing starts until `rigd` has reconciled the Host session: until its first
pass has read the state (while it is still starting, or while the state cannot
be read, when each later pass is a first pass), health restarts wait, and
`rig up`, `rig restart` and a deploy are refused with `HOST_STATE_PENDING`
(retry; `rig down` still works).
When the working Target's or a Preview's stop by the restart cannot be
recorded (a read or a write fails), each later pass tries again, a command you run on the Target records
it first, and health restarts wait for it. While it cannot be recorded,
`rig up`, `rig restart` and a deploy of that Target are refused with
`STATE_WRITE` and a hint to fix the state directory; `rig down` still works. That refusal is
what makes the restart's stop safe: every start takes the next value of a
counter in the state, a Host restart notes the counter's value when it is
recorded, and its stop applies only to runs started before it, whichever
`rigd` records it. A start made before the restart's record would look like
one it stopped, so none is made. A run an older `rigd` started has no place in
that order and counts as started before.

### Health checks

A Service's `healthcheck` is Docker Compose's, with the same keys and
meanings, so one written for Compose mostly moves over as it is
([ADR 0012](adr/0012-compose-healthcheck.md)):

```yaml
services:
  api:
    command: ./api --port ${port}
    ports: { http: auto }
    healthcheck:
      test: http://127.0.0.1:${port}/health # Rig's extension: an HTTP GET
      interval: 30s
      timeout: 5s
      retries: 3
      start_period: 1m
      on_failure: restart # Rig's extension; Compose never restarts for health
  db:
    command: postgres -D ${rig.data}/pg -h 127.0.0.1 -p ${port}
    ports: { pg: auto }
    healthcheck:
      test: ["CMD", "pg_isready", "-h", "127.0.0.1", "-p", "${port}"]
      interval: 10s
  # A worker with no port touches a heartbeat file; the check fails once the
  # file is more than two minutes old.
  worker:
    command: ./worker --heartbeat ${rig.data}/heartbeat
    healthcheck:
      test: test -n "$(find ${rig.data}/heartbeat -mmin -2)"
      interval: 1m
      on_failure: restart
```

- `test`: what one check runs. A string is a shell command, run with
  `/bin/sh -c` in the Service's `working_dir` and passing when it exits 0, as
  in Compose; a string that starts with `/` is a command too (an executable
  path), never a path on the Service's port. Rig's one extension to `test`: a
  string that starts with `http://` or `https://` is an HTTP GET that passes on
  any status below 400, without following a redirect, and must address
  `127.0.0.1` or `localhost`. Compose's lists work too:
  - `["CMD-SHELL", "<command>"]` is the same as the string, except for a URL:
    an HTTP check is written as the plain string, and a URL in `CMD-SHELL` is
    refused;
  - `["CMD", "<program>", "<argument>"]` runs the program with exactly those
    arguments and no shell (Rig quotes each one, references included, so
    nothing is split or expanded);
  - `["NONE"]` turns the healthcheck off.

  References work as in `command`, `${port}` included. Without `test`, a check
  passes when every declared port accepts a connection and, as at start, the
  Service's own process listens on it (a routed port at `127.0.0.1`), so a
  program that took a port the Service closed never passes its checks; a
  Service with no port needs a `test`.

- `interval` (default `30s`, at least `5s`): the time between checks while the
  Service runs.
- `timeout` (default `30s`): how long one check may take before it counts as
  failed.
- `retries` (default `3`): failed checks in a row before the Service is
  unhealthy. One passing check makes it healthy again.
- `start_period` (default `30s`): how long a start may take to pass its first
  check. During start Rig checks every 100 ms, not at `interval`, and the
  Service counts as started, and a Service that `depends_on` it starts, once a
  check passes. The default differs from Compose's `0s` on purpose: Rig's start
  waits for this check, so it needs time to pass. A start that does not pass in
  time fails as `HEALTH_FAILED` and is rolled back.
- `disable: true`: Compose's switch, mainly for a Target patch that turns an
  inherited healthcheck off (`targets.working.services.web.healthcheck:
{ disable: true }`). The Service then behaves exactly as if it had no
  healthcheck, `start_period` included.
- `on_failure`: `report` (default) or `restart`. Rig's one other extension:
  Compose itself never restarts an unhealthy container.

Durations are written as in the rest of `rig.yaml` (`30s`, `5m`, `1h`);
Compose's combined forms such as `1m30s`, and its `start_interval`, are not
read. A Target patch merges into the inherited healthcheck key by key, as any
map does, and a list `test` replaces the inherited one.

Once a Service has started, `rigd` checks it whenever its Target is meant to
run, as Compose does; there is no separate switch. The start check that
passed is its first passing check, so `rig status` shows it healthy at once,
and the next check comes one `interval` later. A process `rigd` started
without seeing it pass (one that survived a `rigd` restart, say) is checked as
soon as `rigd` sees it running with its Target free, then every `interval`. Checks pause while an Operation (an `up`, `down`, `restart`,
deploy, or a restart Rig makes itself) holds or waits for the Target, never
overlap for one Service, and at most four run at once on the Host. A check that
does not answer within its `timeout` failed. A check of a routed Service passes
only while its own process also owns the routed listener, whatever the check
is, so another program answering on that port never counts as healthy.

After `retries` failures in a row the Service is unhealthy; Activity records
it with the check's last output, cut to 200 characters (`web is unhealthy: 3
health checks in a row failed (HTTP 503). Rig restarts it.`), and records
again when a check passes (`web is healthy again: its health check passed.`).
`rig status` and the dashboard show the cached result without running
anything, and `rig doctor` reports an unhealthy Service. Rig sends no alerts.

A failed command check's output is the exit code or timeout and the last
non-empty line the command printed, stderr first, cut to 160 characters.
Status, Activity, the Target logs, a `HEALTH_FAILED` start error and the
dashboard show only that line, with every value from the Service's env files
(its listed `env_file`s and the operator env files, which the dashboard keeps
behind Reveal) replaced by `[redacted]` before it is cut. Rig keeps the last
1 MiB of each stream; when a check printed more, the first line it kept
starts partway through and is left out, so no part of a value cut there is
shown. A value shorter
than 4 characters is left, since it would match ordinary text, and Rig cannot
recognise a value the command changes, such as an encoded one, so a check
should still print a reason rather than a credential.

With `on_failure: restart`, an unhealthy Service is stopped through the
normal stop path, within its `stop_timeout` and under its Target's lock or
queue like any command, and started again with a fresh environment and the
same start check. The first health restart comes at once, the next ones 1
minute, 5 minutes and 15 minutes after the one before, then every hour while
the Service stays unhealthy; a new process must fail `retries` checks again
before it counts. Each health restart is in Activity with the last output.
Health restarts spend none of the automatic-restart budget, and the unhealthy
stretch is recorded on the Service, so a `rigd` that restarts continues the
back-off; an explicit `rig up`, `rig restart` or deploy ends it. When a
health restart's start fails its start check, the Service stays stopped and
unhealthy, and Rig starts it again at the next step of the same back-off,
whatever its `restart` policy and without spending the automatic-restart
budget, until a start passes; it never gives up. `rig status` shows
`unhealthy · restart failed its start check · next attempt in 5m`, Activity
records each attempt, and `rig doctor`'s `rigd/health` check names the failed
restart and its reason until a later restart or check passes. `rig restart`
starts it at once, and `rig down` stops the attempts. After a Host restart such a Service
of the working Target or a Preview stays stopped until `rig up`, as every
Service of theirs does; the stable Target is started by `rigd` as after any
Host restart, which ends the stretch. A health restart records that it owns the
Service before it stops anything, and only a start that passed hands it back.
So whatever goes wrong in between (a stop that fails, a replacement that could
not be stopped or observed, a refused write, `rigd` stopping), the Service stays
on the health back-off: Rig checks it while a process runs and starts it at the
next step while none does.

**Moving from `ready`.** Earlier Rig spelled the start check `ready` and its
budget `ready_timeout`; both are refused now with where they moved. Write
`ready: X` as `healthcheck: { test: X }` (or the block form above) and
`ready_timeout: 2m` as `start_period: 2m`. That also starts ongoing checks,
which `ready` never had, so a running working Target reports `config-drift`
until `rig restart working`, and a deployed Target until it is deployed again.
A Target that keeps running is unaffected: its recorded plan still only gates
start, and status checks it as before.

### Scheduled jobs

A job is a command rigd runs at cron times, such as a nightly import or a
backfill ([ADR 0013](adr/0013-scheduled-jobs.md)). Jobs sit under `jobs:`
beside `services:` and take a Service's Compose names:

```yaml
jobs:
  link-resolver:
    command: pnpm --filter jobs run link-resolver
    schedule: "17 */6 * * *" # 17 minutes past every sixth hour
    timezone: America/Chicago # optional; default: the Mac's own zone
    timeout: 2h # optional; a run still going then is stopped
    environment:
      DATABASE_URL: postgres://127.0.0.1:${services.postgres.port}/melody
      COVER_CACHE: ${services.api.data}/covers
    env_file: .env.jobs
    working_dir: apps/jobs
  mb-mirror:
    command: ./mirror --work ${rig.data}
    schedule: "0 7 * * 3,6" # 07:00 on Wednesdays and Saturdays
    stop_timeout: 1m
```

- **`schedule`** is a standard five-field cron expression: minute, hour,
  day of the month, month, day of the week. Fields take `*`, numbers, ranges
  (`1-5`), lists (`1,15`), steps (`*/6`, `5/20`) and English names (`jan`,
  `mon`); `7` is Sunday too. When both day fields name days, a day matching
  either runs it, as in cron. `@daily` and the other shortcuts are refused
  with the five fields to write instead, and so is a schedule that names no
  day that exists (`0 0 30 2 *`).
- **`timezone`** is an IANA name such as `America/Chicago`, `Europe/Berlin`
  or `UTC`, checked when rig.yaml is read. Without it the schedule is read in
  the Mac's own time zone (System Settings > General > Date & Time) as rigd
  reads it. After changing the Mac's zone, check the next run in `rig status`.
  If it still shows the old zone, give the job a `timezone`, or restart rigd:
  `rigd install` alone keeps a current rigd running (`unchanged`), so stop
  every Target, run `rigd uninstall` and `rigd install`, and start the
  Targets again.
  Daylight saving time follows one rule: a time the spring change skips
  (02:30 on the night clocks jump from 02:00 to 03:00) runs once, at the
  change (03:00); a time the autumn change repeats (01:30 on the night clocks
  fall back) runs once, the first time. So a daily job runs exactly once on
  both nights. A schedule in `UTC` never shifts. When the Mac's clock ran fast
  and is set back, the times it skipped come due as the clock reaches them,
  and a time that already ran, was skipped or was passed over is not acted on
  again: the job's latest 60 such times are recorded with it, so this holds
  across a `rigd` restart too.
- **`timeout`** (such as `2h`, at most `168h`) stops a run that is still going
  then, with SIGTERM and SIGKILL after its `stop_timeout` (default `10s`), and
  records it as timed out. It is elapsed time: correcting the Mac's clock does
  not change it, and time the Mac sleeps does not count. A run's duration in
  status and Activity is still told by the wall clock. Without it a run may take as long as it takes. The
  limit holds while a deploy or another Operation holds the Target: the run is
  stopped at its time, and its end is recorded once the Target is free. A run's
  end in status and Activity is when its process ended, however much later it
  is recorded.
- **`targets`** lists the Targets whose schedule runs the job: `working`,
  `stable`, `preview` (every Preview). The default is `[stable]`, so the
  schedule runs it once, against the Production branch, not again in the
  working copy and every Preview. It decides scheduling only: `rig run`
  runs the job in any Target that is on and deployed, such as `working` to
  try it.
- **References** are the Target's, as in a Service: `${services.<name>.port}`
  and `${services.<name>.ports.<port>}` reach the Target's Services,
  `${services.<name>.data}` is a Service's persistent directory (to share a
  cache with it), `${rig.data}` is the job's own (`<data root>/<job>`), and
  `${environment.NAME}`, `${rig.target}`, `${rig.workspace}` and the other
  `rig.*` values mean what they do elsewhere. `${port}` is refused: a job has
  no port. Environment files work as for a Service, including the operator
  files `<RIG_ROOT>/env/<project>/<job>/{all,<role>}.env`.
- A job cannot share its name with a Service or Tool, and a Target patch
  cannot change a job.

**When a job runs.** A Target runs its jobs on schedule while it is deployed
(no unfinished deploy or transition), meant to run (not stopped with
`rig down`), and on in rig.yaml. The job runs from the Target's checkout: the
working copy for the working Target, the deployed Commit for the stable
Target and Previews, through the same capture wrapper as a Service. rigd checks
for due times every second.

- **No overlap.** If a run is still going at the next scheduled time, that
  time is skipped. Activity records the first skip of a run, and status counts
  the rest on the run.
- **No catch-up.** A scheduled time may start up to 5 minutes late (rigd
  restarting, or the Target busy with a deploy). A time found later than that,
  because the Mac slept or rigd was not running, is dropped and not recorded;
  after a long sleep at most the latest time within those 5 minutes runs.
  `rig status` shows the last and next run.
- **Deploys do not cut a run off.** A deploy stops the previous plan's
  changed Services, never its job runs: a run finishes on the checkout it
  started in, which Rig keeps until the run ends and then removes, and the next
  run uses the new deployment. A deploy that keeps `db` running (see "Which
  Services a deploy restarts") keeps a run's database connection too. `rig
restart` leaves a run alone.
- **What stops a run:** `rig down` of its Target (with its `stop_timeout`,
  shown as stopping like a Service; `--kill` cuts it short), destroying a
  Preview, turning the Target's role off in rig.yaml (noticed within about 10
  seconds), and its `timeout`. Each is recorded as stopped by Rig or timed out.
  A stop Rig cannot confirm fails with `JOB_STOP_UNVERIFIED`: `rig down` still
  stops the Services and then reports it, and a Preview is not destroyed until
  the run is confirmed stopped.
- **rigd restarting** leaves a run going; the next rigd adopts it, never runs
  it twice, and records its exit. A stop Rig had decided on is recorded with
  its cause even across a restart. A Mac restart ends a run, and it is
  recorded as ended with no recorded exit. A time due just after rigd first
  saw a job still runs when rigd restarts within the 5 minutes.
- **A deploy that drops a job** lets its run finish; until then status lists
  it as removed and `rig logs --service <job>` still reads it. The checkout
  it ran in is removed once it ends, retried until that works.

**Running a job now.** `rig run <job>` starts a run at once in the stable
Target, or in the Target you name (`rig run <job> working`,
`rig run <job> preview <branch>`), whether or not the job's `targets`
schedule it there. It answers as soon as the run started,
`melody stable link-resolver started`, and is refused with `JOB_RUNNING` while
a run of the job is going, `JOB_UNKNOWN` (naming the jobs the Target has, or
the command that plans it again when rig.yaml gained the job since) for a job
the Target's plan does not have,
`JOB_UNAVAILABLE` for a Target stopped with `rig down` (or whose last deploy
did not complete), and `TARGET_OFF` for an off Target. While a run is in
progress, the Project cannot be renamed, repointed or forgotten. The working Target picks up a new or changed
job at `rig restart working`; a deployed Target at its next deploy.

**Seeing runs.** `rig status` lists each Target's jobs under its Services:

```
stable  running  main@b8986d0
  api  running  :4000
  Jobs
    link-resolver  17 */6 * * * America/Chicago · last succeeded in 3m12s, 2h ago · next Sat, 18:17 CDT (in 4h)
    mb-mirror  0 7 * * 3,6 America/Chicago · running since Sat, 07:00 CDT (1h)
```

A working or stable Target that rig.yaml turns on but that is not up or
deployed yet lists the jobs it would have, none of them scheduled, each with
the reason; `rig run` and the dashboard's Run now wait until it exists.
A last run that failed, timed out or could not start is listed under
Failures. `rig status --json` (and the dashboard's protocol) has each job's
`schedule`, `timeZone`, `state`, `scheduled` (and a `reason` when not),
`nextRunAt`, the `running` run and the `last` run with its `outcome`
(`succeeded`, `failed`, `timed-out`, `stopped`, `unknown`, `start-failed`),
exit code or signal, duration and skipped count. Every ended run is one
`job` entry in `rig activity`, such as
`link-resolver: succeeded in 3m12s` or `mb-mirror: failed in 41m02s: exit 1`.
A job's output is in the Target logs under its name:
`rig logs stable --service link-resolver`.

### Backups

A backup is a scheduled job with retention
([ADR 0017](adr/0017-backups.md)). Add `backup:` to a job and every run,
scheduled or `rig run`, writes into a fresh directory Rig gives it. Rig never
needs to know what it backs up: there are no database presets, and the
commands are yours.

```yaml
jobs:
  db-backup:
    schedule: "0 3 * * *"
    timezone: UTC
    command: pg_dump -Fc -h 127.0.0.1 -p ${services.db.port} -U melody melody -f "$RIG_BACKUP_DIR/melody.dump"
    backup:
      keep: 14
      restore: pg_restore --clean --if-exists -h 127.0.0.1 -p ${services.db.port} -U melody -d melody "$RIG_BACKUP_DIR/melody.dump"
```

- **`$RIG_BACKUP_DIR`** is a new, empty directory for each run,
  `<RIG_ROOT>/backups/<project>/<target>/<job>/<UTC time>-<number>/` (such as
  `.../db-backup/20261011T030000Z-17/`), mode 0700. Write it as the shell
  variable `$RIG_BACKUP_DIR` (or `$${RIG_BACKUP_DIR}`); `${...}` without the
  extra `$` is a Rig reference. rigd sets it after the env files, so no file
  can change it. The directory's name, its backup id, ends in a number that
  only grows per `<project>/<target>/<job>`, and is never reset: not when
  backups are deleted, a Preview is destroyed and made again under the same
  name, or a Project is forgotten and registered again. Names that differ only
  in case share one number, as they share one directory on the Mac's disk. An
  id is never issued twice, so an id you name can only mean that one backup.
  The number also says which backup is newest: `latest`, `keep` and every
  list go by it, never by the time, so a clock set back or forward cannot
  make Rig restore or keep older data. Backups an earlier Rig made count as
  older than any this one makes, in the order they were made.
- **A run that fails leaves nothing.** A non-zero exit, a timeout, a stop by
  Rig (`rig down`, a Preview destroy) or a start that failed deletes the
  directory the run made. Rig records that it made the directory before the
  command starts: a directory already at the run's path (the start then fails
  with `BACKUP_DIRECTORY`), or one a rigd that stopped mid-start cannot show
  the run made, is left in place, and the run's summary says so. A run that
  exits 0 becomes a backup and its size is recorded; its directory stays as
  the run left it (Rig changes no modes, and the backups root is yours alone).
  A run that exits 0 but deleted or replaced its directory keeps no backup.
- **`keep`** (1 to 1000) is how many successful backups of the job each
  Target keeps. After each successful run only the newest `keep` stay, the
  one that just finished always among them. A failed run never deletes a
  backup, so a week of failures leaves the last good ones in place.
- **Backups stay on this Mac**, outside every Target's data and checkout:
  deploys, `rig down`/`rig up`, `rig restart` and rigd restarts keep them.
  Destroying a Preview (or the Preview limit replacing one) deletes that
  Preview's backups with it. `rig forget` keeps a Project's backups on disk
  and says where; Rig no longer lists them. A job removed from rig.yaml keeps
  its backups too, still listed by `rig backup list`, though it can no longer
  restore them; delete them by hand when you no longer want them. Rig copies
  nothing off the Mac; copy `<RIG_ROOT>/backups` elsewhere yourself
  if you need that.
- Rig deletes only what it recorded, and never through a symlink: a deletion
  never follows one inside a backup, and a backup reached through a symlinked
  directory under `<RIG_ROOT>/backups` is neither written, read nor deleted
  (a run of the job fails with `BACKUP_PATH` instead). A directory inside a
  backup that you may not write in (one the job made unwritable, or a backup
  an earlier Rig sealed read-only) is made writable again for you before it
  is deleted; only the backup's own directories are changed, never a file or
  anything a symlink points at. A backup with another volume mounted inside
  it (a disk image the job left attached, say) is not deleted at all, so
  nothing on that volume is touched; unmount it and the next pass deletes the
  backup. Rig looks for mounts just before it deletes, so do not mount
  anything inside a backup while Rig may be deleting it. A deletion that still fails (a busy disk, a directory another user
  owns, or that mounted volume) is retried every 30 seconds, by this rigd or
  the next; until it succeeds the run's summary says its directory was queued
  for deletion. A backup deleted by hand shows as missing in
  `rig backup list`.

**Making a backup now.** `rig run db-backup` makes one exactly as the schedule
does (in the stable Target unless you name another), and the dashboard's Jobs
tab has **Back up now**.

**Listing them.** `rig backup list [job] [target]` shows every Target's
backups, one job's (`rig backup list db-backup`), one job's in one Target
(`rig backup list db-backup stable`), or one Target's (`rig backup list
stable`), by Target and job, each job's newest first. A job named like a
Target is given with its Target. One form reads differently from other
commands: with no job before it, `rig backup list preview stable` (or
`preview working`) lists the job `preview` in that Target, and
`rig backup list preview preview --deployment <name>` lists it in that
Preview. With a job first, `preview` is followed by a Branch as everywhere
else (`rig backup list nightly-db preview stable` is the Preview of the Branch
`stable`). To list a whole Preview of a Branch named `stable` or `working`,
select it by its name: `rig backup list preview --deployment <name>`; `rig
status` shows each Preview's name, such as `stable-f379ccb9`.

```
stable  db-backup  20261011T030000Z-17  2026-10-11 03:00:41Z  13 MB  schedule  run 4f1c2b3a
stable  db-backup  20261010T030000Z-16  2026-10-10 03:00:39Z  13 MB  schedule  run 0a1b2c3d

In /Users/you/.rig/backups/melody/<target>/<job>/<id>
```

`--json` gives each backup's `target`, `job`, `id`, `path`, `run` (the run
that made it, as `rig activity` names it), `trigger`, `startedAt`,
`finishedAt`, `bytes`, and `missing: true` when its directory is gone.
`rig status` adds a line under each backup job,
`backups 2 of 14 kept, 26 MB · latest 20261011T030000Z-17, 9h ago`, and
`rig status --json` has it as the job's `backup` (`keep`, `restore`, `count`,
`bytes`, `latest`).

**Restoring one.** `rig backup restore <job> <backup-id|latest> [target]`
runs the job's `restore` command once, in the stable Target unless you name
another (`working`, `preview <branch>`):

- It runs the same way `rig run` runs the job: from the Target's checkout, in
  its `working_dir`, with its `environment`, env files and references, under
  the job's name in `rig logs`. `$RIG_BACKUP_DIR` is the chosen backup.
  Nothing stops the command writing into it, so a restore should only read
  it.
- It asks first, naming the backup and its size, unless you pass `--yes`.
  Without a terminal to ask on it is refused with that hint. `latest` is
  resolved before it asks, so what you confirm is what is restored.
- It waits for the restore to end and exits 1 unless it succeeded
  (`rig logs <target> --service <job>` has its output). Ctrl-C stops waiting;
  the restore goes on, and `rig activity` shows how it ends.
- **It does not stop Services.** The restore command must replace what it
  restores itself, as `pg_restore --clean --if-exists` drops and recreates
  each object. If your restore needs a Service quiet, the command must see to
  that itself: a restore needs its Target running, since a Target stopped
  with `rig down` runs no job (`JOB_UNAVAILABLE`). Whether Rig should stop
  named Services around a restore is an open question (ADR 0017).
- It is a run of the job: refused with `JOB_RUNNING` while a run of the job
  (or another restore) goes, and a scheduled time while it goes is skipped.
  `rig down` stops it, and the job's `timeout` applies.
- It is recorded in Activity as `restore` twice: `started` (naming the job and
  backup) and then `succeeded`, `failed` or `stopped`.
- A job without `restore` is refused with `BACKUP_NO_RESTORE`, a job without
  `backup` with `BACKUP_NOT_CONFIGURED`, an id that is not there with
  `BACKUP_UNKNOWN` (naming the ones there are), and a backup whose directory
  was deleted with `BACKUP_MISSING`. A run of the job that ended just before
  is recorded first, so its retention runs before the backup is chosen: if
  it let the chosen one go, the restore is refused with `BACKUP_EXPIRED`
  rather than read a deleted backup.

The dashboard's Jobs tab, on a Target or the Project, lists each backup job's
backups with their times and sizes, and has **Back up now** and a **Restore**
per backup that asks you to type the job's name. The dashboard's server checks
what was typed, so nothing in a page can skip it.

### Databases and other local dependencies

A database is an ordinary Service: a `command`, a port, and its data under
`${rig.data}` so each Target gets its own. `docs/examples/multi.rig.yaml` has a
PostgreSQL Service (`db`) that initializes its cluster on first start and
listens on loopback, and an API that reads its port through a reference. To
back a database up on a schedule and restore it, see [Backups](#backups).

### Environment, builds, and startup

Every build and process runs under `/bin/sh -c` in the Target workspace, or
for a Service's `command`, `build` and healthcheck command in its
`working_dir` inside it. Rig
composes its environment fresh for each invocation, each layer replacing names
of the one before:

1. the baseline: `PATH`, `HOME`, `USER`, `LOGNAME`, `LANG`, `LC_ALL`,
   `LC_CTYPE`, and `TZ` from the shell that ran `rigd install`, plus a
   `TMPDIR` Rig owns for the Target (`<RIG_ROOT>/tmp/<target id>`, mode 700).
   `USER` and `LOGNAME` name the operator's account as that shell had it, so
   tools that find the operator's login by account name (the macOS Keychain,
   for example) work as they do in a terminal
2. the top-level `environment`
3. the Service's own `environment`
4. the top-level `env_file` entries, in the order listed
5. the operator's Project files `<RIG_ROOT>/env/<project>/all.env`, then
   `<role>.env` (`working.env`, `stable.env`, or `preview.env`)
6. the Service's `env_file` entries, in the order listed
7. the operator's Service files `<RIG_ROOT>/env/<project>/<service>/all.env`,
   then `<role>.env`

A Service never reads another Service's `environment` or files. A Tool build and
dependency installation get the Project layers only (1, 2, 4, 5). Nothing else
of the daemon's or the installing shell's environment reaches a Project's
processes: no `SHELL`, tokens, or Rig's own variables. Declare what a
process needs in `environment` or an env file. Git discovery (`rig init`) is Rig's
own tooling; it runs with the login basics of
that shell and ignores `GIT_DIR` and `GIT_WORK_TREE`, so it always describes
the directory it was asked about. A build writes its output to the Target's
logs under the Tool name, and dependency installation under `setup`.

`environment` is public configuration and is recorded in the Target plan. Secrets
belong in env files: their values are read when an invocation starts and go
only into that process's environment, never into references, plans, build
receipts, errors, or logs. Because files are read again on every start,
`rig restart` picks up a changed file, and so does a deploy, which restarts
just the Services whose composed environment changed (it compares a keyed
digest, never a value); a changed file does not rerun a completed build.

A listed `env_file` is required: when it is missing the command fails as
`ENV_FILE_MISSING` naming the path before any build or process runs. A deploy
that starts its Target composes each Service's environment once its builds have
run, which may write such a file, and before it stops anything: an env file
refused for any reason (the codes below) fails the deploy with that refusal,
with the previous Deployment still running. The operator files under `<RIG_ROOT>/env/` are optional and are the usual home for
secrets, since they sit outside every checkout and so work for the Stable
Target and Previews too. The dashboard's Environment tab edits them, the
Project's, each Service's and each job's, with values masked until revealed,
and keeps them mode 600; Activity records which names changed, never a value.
A save lands only on the file its changes were made against: when the file
changed meanwhile (in an editor, or another dashboard), the save is refused,
the unsaved changes are kept, and the tab names what changed until you review
them against the current file. A value field holds one line, so text with line
breaks is refused when pasted or dropped there, and a revealed value that has
them does not open for editing; edit the file in an editor for those, written
as `NAME="first\nsecond"`. A listed path may be absolute, start with `~/` (the
operator's home; `~user` is rejected as `invalid_path`), or be relative to the
Target workspace (never to a Service's `working_dir`). On the stable Target and Previews a relative path must stay
inside that workspace (`path_outside_target` otherwise) and is read from the
checked-out revision. An env file inside a Git repository must be ignored by
Git, otherwise the command fails as `ENV_FILE_TRACKED`: never commit a file
that holds secrets. When Git is present but cannot answer, the command fails
as `ENV_FILE_UNVERIFIED` rather than loading an unchecked file. A file other users can read still loads, with a warning in
the Target log asking for `chmod 600`. `rig doctor` reads each env file a
recorded Target's plan lists, as it is now, and fails `<target>/env-files`
(`env-file-unusable`) for each one Rig cannot use: refused with these codes, or
with `ENV_VALUE` for a value Rig refuses. It names the file, who reads it and the
refusal's hint, never a value, for a running Target too, whose processes keep
running. It judges each file alone and as it is, not as a build may rewrite it,
so it does not say whether a start will succeed. An absent optional file under
`<RIG_ROOT>/env/` is no finding.

When a file supplies a name that `environment` or a lower file also supplies,
the Target log notes the name and the sources, never the values. One case is
refused rather than noted. If a `command`, `build`, or healthcheck command reaches a
public `environment` value through a reference, directly or through another
`environment` value, that value is already part of the command text. A file that gives
the same name a different final value would make the command text and the
process environment disagree, so the invocation fails as `ENV_CONFLICT`,
naming the name, the Component, and the two sources. An equal value is no
conflict. Remove the name from the file, or have the command read `$NAME` from
the environment instead of referencing it.

An env file holds one `KEY=value` per line, with an optional `export`, single
or double quotes, and a `# comment` after the value (after the closing quote of
a quoted one; a `#` inside quotes is part of the value). Anything else, such as
a bare `KEY`, an unclosed quote, or text after a closing quote, is rejected as
`ENV_FILE` naming the file and line. Its contents are plain data and never
take part in `${...}` references.

A value reaches a process exactly or is refused. An env file must be UTF-8 (a
BOM and CRLF line ends are fine), and a value or other text whose bytes are
not, a value holding a NUL character, or the name `__proto__` is refused as
`ENV_VALUE`, naming the file, the line and the name, never the value. Bytes in
a comment, on its own line or after a value, change no value, so a process
still starts from such a file (a `#` inside quotes is part of the value, not a
comment); the dashboard refuses to edit it, since saving could not keep them.
The same refusal covers a NUL or an unpaired surrogate in a value in
`rig.yaml`, in `environment` or reached through a `${...}` reference, when the
config is read; and a plan recorded earlier that holds one, when a process
would start from it.

A file written before Rig refused these keeps its bytes: nothing rewrites it. A
Service already running keeps running, since a process reads its environment
only when it starts, and its shell health check goes on with the rest of the
file, reading it as Rig always did (the invalid bytes replaced, `__proto__` and
a value with a NUL left out, as no process ever got them) and noting the
refusal once in the Target log. Anything that would start from the file is
refused until that line is fixed in an editor: a `rig restart` or a deploy that
starts its Target before either stops anything, and a start after a crash, a
job run or a restore when its turn comes. The dashboard shows the file's names
and the refusal, and neither reveals nor changes anything in it until then.

Each declared `build` is one build unit: the top-level `build` is the shared
unit, and every Service and Tool `build` is its own. Units run one at a time,
the shared unit first, then Service units in dependency order, then Tool units
by name. Two units with the same command text are still two units. A unit runs
within `build_timeout` (its Service's or Tool's own, else the top-level one,
else ten minutes), and dependency installation on the stable Target and
Previews within a fixed ten minutes. A command past its budget is killed
together with anything it started, what it printed until then is kept in the
Target logs, and the command fails as `BUILD_TIMEOUT` or
`DEPENDENCIES_TIMEOUT`, naming the unit and the budget that ran out. A failed
or timed-out build starts nothing and leaves the previous installed executable
in place.

On the stable Target and Previews, builds belong to the Deployment. Every
deploy, including `--no-up`, builds all units of the new Commit's checkout
before the previous Deployment is stopped, and records each unit as started,
then succeeded or failed. `rig up` and `rig restart` start that prepared
Deployment and never build, whatever happened to a build's output since; if a
Service no longer starts because its build output is gone, deploy with
`--force`. A deploy of the same Commit is `unchanged`; `--force` checks the
Commit out again and builds a fresh Deployment. Rig cannot know what a shell
command did when `rigd` stopped before its outcome was recorded, so it never
runs that unit again under the same Deployment: `rig up`, `rig restart`, and a
plain deploy of the same Commit are refused as `BUILD_UNKNOWN`, and
`rig deploy <target> --force` (or a new Commit) is the way through. Each build
and dependency installation is recorded with its process group (pid and birth
time) before its command runs. The group counts as running while any process
in it does, even after the command's own shell has ended, and a process a build
leaves running in the background is stopped when the build ends (the build
fails `PREPARATION_LEFTOVER`, its record kept, when it cannot be). So a build
that outlives a `rigd` that died is never lost: the next daemon's startup pass
stops it on every Target, `rig status` and the dashboard say so while it runs,
`rig down` stops it (and says `stopped`), the next build of the Target stops it before it begins, and
`rigd uninstall` refuses with `TARGETS_RUNNING` while one may still run. A
Deployment with a failed or missing unit is refused as
`PREPARATION_INCOMPLETE` the same way. Builds see `env_file` values when they
run, but a changed value never reruns a completed build; it reaches the next
process start.

On the working Target, Rig cannot see which files a build reads, so explicit
commands build current source: `rig up` runs the unit of every Service that is
not running and of every Tool, with the shared unit first when any of them
runs; with every Service running and no Tool it builds nothing. `rig restart`
runs every unit. A working Target that is already planned keeps its plan across
`rig up`; when `rig.yaml` changed since, the result carries a warning that
running Services still use the earlier plan, and `rig restart` applies the
current file.

`rig up`, `rig restart`, an activating deploy and the start after a Mac
restart then work in this order:

1. Each Service in dependency order, but those at the end of the plan that no
   path needs, which start in step 4: the process start, then its start check.
   That is its healthcheck passing within `start_period`; without a
   healthcheck (or one without `test`), every declared port accepting a
   connection; without ports either, that the process
   survived the start grace period. Then its listeners are inspected. A
   Service that was already running is skipped, except that one another
   Service lists in `depends_on` is verified the same way first, so a
   dependent never starts against a running but unready dependency.
   `depends_on` gates starting only: a dependency that stops later does not
   stop its dependents.
2. Tools are installed. The executable is republished only when the built
   file, its destination, the Tool's declared policy, or (for a source-file
   `bin`) the recorded bun changed, and is
   otherwise reported `unchanged`; a daemon restarted from another shell
   republishes nothing (a `rigd install` that records a different bun
   republishes each source-file Tool's shim). `deploy --no-up` publishes no Tool; the later `rig up`
   does, under its own checkpoint. Until then a source-file Tool already published
   keeps running the Commit it was published from, whose checkout Rig keeps for it.
   Installed executables share one `bin/`
   directory across every Project and Target on the Host: `<tool>` for the
   stable Target, `<tool>-dev` for the working Target, and `<tool>-<preview
name>` for a Preview. Two Projects that both install `cli` on
   their stable Target therefore collide, and the second is refused with
   `ARTIFACT_CONFLICT`, which names the owning Project, Target, and Tool;
   rename one of the Tools. A Tool whose owning Target no longer exists (a
   `rig forget` left it, or the Target's record was lost) is no conflict: the
   Target that publishes there next takes it over, as long as its bytes are
   still the ones Rig published. `bin/rig` and `bin/rigd` go only to a Target
   whose repository is the one that published them (see below). `rig doctor`
   names such Tools (`tool-owners`) until then.
   An executable Rig did not install is never overwritten
   (`ARTIFACT_UNOWNED`), and one that was edited by hand after installation
   is neither replaced nor retired (`ARTIFACT_CHANGED`, which blocks
   `rig down preview <branch> --destroy` too): both name the file, and moving or
   deleting it is the way through.
3. The Services of step 1 are checked again, and every path is published in
   one change.
4. The Services at the end of the plan that no path needs, in dependency order,
   each with its start check, while the paths serve.
5. When step 4 started any, every Service is checked again. A deploy commits
   only after this.

`rig down` stops each running Service, dependents first, each within its
`stop_timeout`. A start that fails rolls back the processes that command
started, within the same grace. One that fails in step 4 or 5 has already
served: the paths it published are withheld again before anything stops.

Rig has no hooks and no plugins. Run a database as an ordinary Service whose `command`
starts it, and put preparation steps in a `build` or in the script `command`
invokes. A `command` whose executable the shell cannot find fails as
`PROCESS_EXITED` with exit code 127 and a hint that names the missing tool
problem instead of waiting out `start_period`.

### Localhost binding

Every process Rig starts must listen on localhost only. `command`, a
healthcheck's `test`, and `build` are checked when the config is parsed, and
`command` and `test` again after references are resolved: an explicit bind flag such as `--host`,
`--bind`, `--listen`, or `--addr` must name a literal `127.0.0.1` or
`localhost` (not a reference), and a wildcard
address (`0.0.0.0`, `::`, `[::]`) is rejected anywhere in the command,
including inside a quoted wrapper like `sh -c "..."`. In `environment`, bind-style
keys (`HOST`, `HOSTNAME`, `BIND`, `BIND_ADDR`, `BIND_ADDRESS`, `BIND_HOST`,
`LISTEN`, `LISTEN_ADDR`, `LISTEN_ADDRESS`, `LISTEN_HOST`, `ADDR`, `ADDRESS`)
may not hold a wildcard address; other values are not inspected, because
`HOST` often names a public hostname rather than a bind address. A process
that reads its bind address from somewhere Rig cannot see is your
responsibility. A string `test` that starts with `http://` or `https://` in
any letter case is an HTTP probe: the whole string must parse as a URL with
no username or password and a hostname of `127.0.0.1` or `localhost`. Query
strings may mention other hosts. Any other `test`, a list form's arguments
included, is a command and follows the command rule.

### References

`command` (a Service's or a job's), a healthcheck's `test` (each argument of a
list form), `build`, `bin`, `environment` values, and `env_file` paths may use
`${...}`
references. A reference is the exact path of one value
in the selected Target's own settings (the base config with that role's patch
applied), a port, or one of the `rig.*` values Rig generates:

- `${environment.<NAME>}` and `${services.<service>.environment.<NAME>}`: a
  public `environment` value. Values may reference each other; Rig resolves
  them recursively.
- any other scalar setting by its path, such as
  `${services.api.stop_timeout}` or `${services.api.healthcheck.interval}`.
- `${port}`: in a Service's own settings (`command`, `build`, `healthcheck.test`,
  `environment` values, `env_file` paths), the concrete number of that
  Service's port when it declares exactly one. With no port or several it is
  refused (`no_port`, `ambiguous_port`) with what to write instead.
- `${ports.<port>}`: in a Service's own settings, one of its declared ports by
  name.
- `${services.<service>.port}`: anywhere, that Service's only port, under the
  same rule as `${port}`.
- `${services.<service>.ports.<port>}`: anywhere, the concrete number of a
  declared port in this Target.
- `${services.<service>.data}`: anywhere but a shared or Tool `build`, that
  Service's persistent directory in this Target, so a job or another Service
  can share it.

  `${port}` and `${ports.<port>}` belong to the Service whose setting holds
  them; a value read through a reference keeps its own Service, so
  `${services.web.environment.URL}` holding `${port}` is always web's port. A
  top-level value, the shared `build` and a Tool `build` have no Service, so
  they are refused there (`invalid_context`); use the long forms. Each is
  still an explicit mapping you write, such as `PORT: ${port}`: Rig sets no
  variable the configuration does not name
  ([ADR 0005](adr/0005-services-use-platform-independent-inputs.md)), apart
  from the `_RIG_` variables that carry a shell command's references (see
  below).

- `${rig.target}`: the Target's name: `working`, `stable`, or the Preview's
  name. It is the only reference a `domain` may contain.
- `${rig.workspace}`: the Target's checkout, which is the repository for the
  working Target.
- `${rig.data}`: this Service's or job's persistent directory in this
  Target (`<data root>/<name>`). It is only available inside a Service or a
  job.
- `${rig.host}`: the Target's hostname when it has a route (a hostname with a
  `proxy`, or with the default route to its one Service with one port),
  otherwise empty.
- `${rig.url}`: `https://<hostname>` when the Target has a route;
  `http://127.0.0.1:<port>` of the `/` upstream when it has no hostname, the
  upstream being the `proxy` entry for `/` or, without `proxy`, the one Service
  that declares ports when it declares exactly one; otherwise empty.

References are checked when the config is parsed, for the base config and for
each role's patched settings, so a typo never reaches a shell. Each rejection
names the field that holds the reference, such as `services.web.command`:

- `unknown_reference`: no such path.
- `reference_not_scalar`: the path names a map or list, not one value.
- `reference_into_targets`: the path reaches into `targets`. A reference reads
  the selected Target's settings, not another role's patch.
- `reference_cycle`: values reference each other in a loop.
- `renamed_reference`: the path goes through `env`, which is `environment`
  now; the message names the new path.
- `no_port` and `ambiguous_port`: `${port}` or `${services.<service>.port}`
  for a Service that declares no port, or several.
- `invalid_context`: `${rig.data}` outside a Service or job, `${port}` or
  `${ports.<port>}` outside a Service, or a shared or Tool `build` that reaches
  a Service's `environment` or data (`${services.<service>.data}`), directly
  or through another value. Those builds run with Project inputs only.
- `unsafe_reference`: a reference in a shell command sits where bash could
  read its value as code (see below). The message names the place and what to
  write instead.

Because the base config is checked by itself, a value that only a role patch
defines cannot be referenced from the base; give it a base value and let the
patch replace it. Env file contents are never referenceable. Write `$${VAR}`
for a literal `${VAR}` the shell should expand; `$VAR` is always left to the
shell.

Because `command`, a shell `test`, `build` and a backup `restore` run under
`/bin/sh -c`, Rig never writes a referenced value into their text. Each
reference becomes a quoted expansion of a variable named for what it
references, such as `"$_RIG_rig_workspace"` or `"$_RIG_environment_TOKEN"`
(`${port}` in a Service is named by that Service's port, such as
`_RIG_services_web_port`), and the value reaches the command in that variable
through its environment. A path with anything but letters and digits between
its dots, such as `environment.DB_URL` or a Service named `web-api`, is named
the same way and ends in `__` and a short hash of the whole path, so no two
paths share a name. A name never depends on the value, so an unchanged
command reads the same in every checkout and a deploy can keep its Service
running. The shell expands a variable as data: the
value is one word, and nothing in it, whether `$(...)`, a backquote, a
quote, `$VAR`, a brace or a leading `~`, is read as shell syntax. So a
repository under `~/Projects/My App` is still one argument. Inside the
author's double quotes the variable is written as `${_RIG_...}`, and inside
single quotes the quote is closed around it (`'"${_RIG_...}"'`), so the value
lands where the author put the reference. Each invocation gets the variables
of its own commands only (a Service's command, health check and build; a
job's command and restore). Rig reserves the `_RIG_` prefix: an `environment`
key, an env-file name or a name set in the dashboard that starts with it is
refused, so no variable of yours is ever replaced by one. A string
`test` that resolves to an HTTP URL is handed to the HTTP probe as text, and
each argument of a `CMD` test is quoted whole. Values substituted into
`environment`, `domain`, `env_file`, and `bin` are plain text.

A reference in a shell command is refused (`unsafe_reference`) when the config
is read, before anything runs:

- anywhere in a command that holds arithmetic or a construct that takes a
  variable name: `((`, `$[`, `[[`, an array subscript (`[` right after a name,
  such as `a[...]` or `${a[...]}`), an indirect or substring expansion
  (`$${!name}`, `$${x:1}`), or `let`, `declare`, `typeset`, `local`, `read`,
  `readarray`, `mapfile`, `unset` or `printf -v`. Bash evaluates a value there
  as an expression or a name, and an array subscript in it runs commands, even
  from a variable. The rule matches the command with line continuations
  joined and every quote and backslash removed, as the shell reads `a\`,
  newline, `[` as `a[` and `l""et` or `\let` as `let`. It is coarse, so it
  may refuse a command that only looks like one;
- in or after a heredoc (`<<EOF`, `<<'EOF'`), whose body Rig does not read;
- inside `$'...'` quoting, and right after a backslash (write `$${NAME}` for
  a literal `${NAME}`).

Pass such a value through the environment yourself: declare it, such as
`environment: { WORKSPACE: "${rig.workspace}" }`, and write `"$WORKSPACE"`
in the command or `$WORKSPACE` in a heredoc. Keep a value you do not control
out of arithmetic, where bash evaluates a variable too. A command that runs
its own arguments as code, such as `eval`, `sh -c` or `trap`, still runs a
value given to it.

A plan recorded by a Rig from before these variables holds its values in the
command text and keeps running so; `rig doctor` compares it with today's plan
as that Rig would have written it, so an upgrade alone is no drift. The next
deploy records the new form, which restarts the Services whose commands
reference a value.

Not every config change needs a CLI command. Advanced or structured Project
policy may be edited directly in config or through a future Rig UI, while
`rig doctor` and preflight validate the result.

Rig serializes its own config edits with `rig.yaml.lock` beside the file, a
lock (see the startup lock under Setup) that an edit which crashed holds no
longer. An edit refused as `config_locked` names the lock file and the live
pid holding it.

Current config surface:

- `rig config` prints validated Project config and its source path.
- there is no `rig config set`.
- managed fields such as Project identity are not simple settable fields.
- only reads, such as `rig config` and `rig status`, take `--json`; there is no
  global flag. An action answers with its exit code and a line saying what it
  did, and a failed action's code is read from `rig activity`.

Config is YAML only: a Project uses `rig.yaml` and the Host uses
`<RIG_ROOT>/config.yaml`. No other file name or format is read; `.yml` is
unsupported. YAML accepts one document with comments,
rejecting duplicate keys, tags, anchors, aliases, and merge keys. Supported
structured edits preserve comments/order or refuse before mutation.

A Project is its Git repository: every command run inside a linked worktree
(`git worktree add ../wt feature`, or one kept inside the repository such as
`.worktrees/feature`) resolves to the main
working tree, so the registered path stays the main checkout. The Production
branch comes from the Project or Host config (at `rig init`, from
`origin/HEAD`), never from the worktree's checked-out Branch. A directory in
the worktree finds its Project config at the same place in the main checkout,
searching upward from the deepest directory the main checkout holds there as
a plain directory of its own (not a symlink or a separate repository), and the
main checkout's `rig.yaml` is the one read: an uncommitted or branch-only edit
to the worktree's copy does not change the Project. `rig deploy preview` without a
Branch still deploys the worktree's own Branch.

`rig rename <name>` and `rig repoint <path>` require stopped Targets (none
running, meant to run, or mid-recovery) and validate registered identity/path
conflicts. They do not delete Project data. `rig rename <current name>` is
"unchanged" and leaves the config file alone. `repoint` requires the new
directory to be a Git working repository (`GIT_REQUIRED` otherwise, since
deploys would fail there) and re-plans the working Target from
its config with the same port reservation as `rig up`: a port that another
Target records is refused with `PORT_RESERVED` and the registration is left
unchanged.

A Project name is 1 to 128 letters, digits, `_` or `-`, starting with a letter
or digit. Names that differ only in case are one name, since a Mac's disk does
not tell `alpha/` from `ALPHA/`: `rig init` and `rig rename` refuse one that a
registered Project's differs from only in case (`PROJECT_CONFLICT`), and a name
over 128 characters (`PROJECT_NAME`, or the config error naming `name`).
Projects registered so before these rules keep working, and `rig doctor`
reports them as `project-names`. To separate two such Projects, rename one; to
shorten an overlong name, change `name` in its `rig.yaml` and run `rig rename
<that name>` in its repository.

`rig rename` carries everything named after the Project. Its operator env
directory `<RIG_ROOT>/env/<old>` becomes `<RIG_ROOT>/env/<new>`, files and
modes unchanged, and every recorded plan reads its convention env files there,
so the working, stable and Preview Targets keep their values. When another
Project, registered before the case rule, reaches the same directory by a name
that differs only in case, the directory is copied instead, so both keep their
values, and a warning asks you to remove from each what belongs to the other.
A `<RIG_ROOT>/env/<new>` that exists already (left by a forgotten Project, say)
is refused with `ENV_DIRECTORY_TAKEN` before anything changes. An `env_file` that
`rig.yaml` lists is left as written: it is required, so one that pointed into
the old directory fails the next start, naming the file. Before anything
changes, the rename is recorded on the registration: the new name, which no
other Project may then take by `rig init` or `rig rename`, and how the env
directory is carried (a copy is made aside and published whole). A failure
puts rig.yaml and the env files back. A rename interrupted by a crash is
reported by `rig doctor` (`project-rename`): `rig rename <new name> --project <current name>`
finishes it, and `rig rename <current name> --project <current name>` undoes it, whatever step it
reached; any other rename of the Project is refused with `RENAME_PENDING` until
then. One that only writes the registered name back to a hand-edited rig.yaml
is finished by running it again. When the env files were moved and a new
directory was made under the old name since (by the dashboard's Environment
tab, say), finishing and undoing both refuse with `ENV_SPLIT`, keeping the
record, until you move what you need into one of them and the other aside. Rig keeps the
names a Project had: a deployed Commit whose `rig.yaml` still names an old one
is the Project's own, so `rig doctor` reports it as passing
(`<target>/name`) instead of identity drift, and that Commit deploys and rolls
back as before. Commit `rig.yaml` with the new name, and the next deploy records
it. A Tool ownership conflict names its owner by the Project's current name.

`rig forget <name>` removes a Project's registration under the same stopped
requirement. The repository and its `rig.yaml` are not touched, and the Project's activity history is kept. A Preview must be
destroyed first (`rig down preview <branch> --destroy`), because forgetting
would orphan its data; `forget` refuses with `PROJECT_TARGETS` naming the
Previews. Stopped working and stable records go with the registration, and a
warning names the live workspace and data root that remain on disk for the
operator to delete, and any checkout kept because a source-file Tool that stays
installed runs from it. The warnings are also the message of its `rig activity`
record, which is how the dashboard shows them on the page a forget lands on.

Before the records go, `forget` withdraws every route its Targets publish,
confirmed by Caddy, so a hostname a forgotten Project served can be deployed
again at once, by the same repository registered again or by another Project.
When a route cannot be withdrawn (Rig's Caddy runs but does not answer,
`PROXY_UNREACHABLE`; the external Caddy refuses the reload, `ROUTE_RELOAD`),
the forget is refused with that code and nothing changes: the Project stays
registered and its routes stay as they were. Fix what the hint names and run
`rig forget` again. A Project whose Targets publish no route never needs Caddy
to be forgotten.

`forget` leaves the Project's Tools in `<RIG_ROOT>/bin`, so a command on your
`PATH` keeps working, and a warning names them. Rig no longer owns them: the
next deploy, `rig up` or `rig restart` that publishes a Tool of the same name,
from the same repository registered again or from another Project, replaces
it by atomic rename, as an upgrade does. `rig` and `rigd` are the exception,
since rigd's system job runs `<RIG_ROOT>/bin/rigd` and any repository may call
itself `rig`: Rig records which repository published them (its root commits,
the same in every clone) and hands them only to a Target of that repository,
registered again from any clone. Every other repository is refused
`ARTIFACT_CONFLICT`, and so is every repository when they were published before
Rig recorded that, or when git cannot identify the checkout. A shallow clone
(`git clone --depth`) cannot prove its history, so it is refused too
(`repository-shallow`) and never recorded: run `git fetch --unshallow` in the
Project's repository, then deploy again. Rig reads that history in the
Project's registered repository, at the deployed Commit. On such a Host,
upgrade Rig with the manual steps of the rig:rigd skill's upgrade reference. A
recorded `rig` Project's own deploys are no takeover and work as before; the
next one records its repository. Delete a Tool you no longer want, except
`<RIG_ROOT>/bin/rig` and `<RIG_ROOT>/bin/rigd`: they are Rig itself, and
rigd's system job runs `bin/rigd`.
Until a Target takes one over, `rig doctor` names it (`tool-owners`, passing).
A Tool that was edited after Rig published it is never replaced or removed:
publishing there fails as `ARTIFACT_CHANGED` until you move or delete the
file, and `tool-owners` fails while it is there. Never move or delete a changed
`rig` or `rigd`: put back the bytes Rig recorded (the SHA-256 in its ownership
record under `<RIG_ROOT>/installed/owners`) by copying them to a temporary name
beside it and renaming that over it, then deploy, as the rig:rigd skill's
upgrade reference says. The same holds for a Tool
an earlier `rig forget` left with its old owner, so a Host that had one
recovers without any step of its own.

A moved repository is recovered from inside it: `cd <new path> && rig repoint .`
selects the Project by the config's name, so the registered path may differ.
Until then, a `--project` command whose registered directory no longer exists
fails with `PROJECT_MOVED`, naming the old directory and the repoint command;
`rig status` carries the same text as a warning and `rig doctor` reports
`project-config` with reason `directory-missing`. Running another command from
an unregistered copy fails with `PROJECT_PATH_CONFLICT`, which names both
directories. `rig init` over a conflicting registration names the registered
Project and path, and whether `repoint` or `rename` resolves it.

Editing `name` in the config by hand is adopted the same way: `rig rename <new
name> --project <old name>` (or `rig rename <new name>` from the repository)
accepts a config that already declares the new name and updates the
registration. Until then every command that reads the config
fails with `PROJECT_IDENTITY`, naming both names and that command, and `rig
doctor` reports `identity-drift` with the same hint.

## Provider Boundary

`rigd` resolves Host config and Project config into a runtime plan before
calling providers.

Providers receive everything they need from that plan. They do not read Host
config, Project config, or global path helpers themselves. The bundled
providers are the `rigd` process supervisor, the Caddy router,
the Git source store, the artifact installer for Tools, and the command
runner; their contracts live in `src/providers/contracts.ts`.

Tests supply isolated provider interfaces and `RIG_ROOT`. There are no
`--state-root` or `--config` path overrides.
Caddy command reload requires an explicit nonblank command; the manual
policy never substitutes a default reload command.
