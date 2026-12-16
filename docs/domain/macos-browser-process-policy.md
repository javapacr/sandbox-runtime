---
domain: macos-browser-process-policy
parent: null
type: domain
related: []
last-reviewed: 2026-12-16
---

## Overview

`allowBrowserProcess` (boolean, default `false`, macOS only) lets a sandboxed command launch Chrome/Chromium, e.g. the Chrome that `agent-browser` spawns. When set, `generateSandboxProfile` in `src/sandbox/macos-sandbox-utils.ts` appends a browser block to the Seatbelt (SBPL) profile after the base rules:

- `(allow mach*)`: Crashpad bootstrap registration, window server, CoreDisplay and GPU service lookups, task ports.
- `(allow process-info*)`: Chrome manages renderer, GPU, utility and crashpad child processes.
- `(allow iokit-open)`: GPU process and display management.
- `(allow ipc-posix-shm*)`: renderer ↔ GPU shared memory.
- `(allow sysctl-read …)` for every name in the exported `BROWSER_SYSCTL_READS`: `hw.model`, `hw.product`, `hw.target`, `kern.boottime`, `kern.hv_vmm_present`, `machdep.virtual_address_size`, `sysctl.proc_translated`.

The value resolves per call in `sandbox-manager.ts` as `customConfig?.allowBrowserProcess ?? config?.allowBrowserProcess`. Filesystem and network restrictions stay enforced either way.

## Decisions & Constraints

- The base profile allows `sysctl-read` only for a hardcoded name list, and no config option extends it. Browser sysctls are therefore granted through `BROWSER_SYSCTL_READS`, and only inside `if (allowBrowserProcess)`. Without the flag the profile contains none of them.
- `kern.hv_vmm_present` is mandatory. Chrome's `base::mac::IsVirtualMachine()` `PCHECK`s `sysctlbyname("kern.hv_vmm_present")` and aborts the browser process on EPERM (`FATAL:base/mac/mac_util.mm … Check failed: Operation not permitted`). Browser flags such as `--disable-gpu`, `--no-sandbox` and `--use-mock-keychain` do not avoid it.
- The other names are identity sysctls Chrome probes at startup. All grants are read-only; the profile's only `sysctl-write` stays `kern.tcsm_enable`.
- `kern.uuid` is excluded. Chrome also probes it, but it is a stable host fingerprint and nothing shows Chrome needs it to start.
- This widens the sandbox surface considerably (any Mach service, other processes, IOKit drivers). Enable it only when browser automation is needed; the README carries the security warning.

## How to Extend / Modify

- If Chrome fails at startup on another sysctl, add the name to `BROWSER_SYSCTL_READS`. Do not add it to the base `sysctl-read` list, and do not grant `sysctl-write`.
- To find which sysctl is denied, call `sysctlbyname` from inside the sandbox (the test file's `ctypes` probe does this) and look for EPERM.
- `test/sandbox/macos-browser-sysctl.test.ts` checks that every listed name is emitted with the flag, is absent without it, and never appears inside a `sysctl-write` block. Its live `sandbox-exec` probes skip when nested `sandbox_apply` fails with EPERM, which is the case inside a pi sandboxed session. Run them unsandboxed with `bun test test/sandbox/macos-browser-sysctl.test.ts`.
- This fork commits `dist/` (gitignored, so `git add -f`), because consumers install it as a git dependency and git deps do not build. Rebuild and commit `dist/` with every `src/` change.

## Related Domains

- `docs/sbpl-probe-allowedIPs.md`: separate macOS SBPL probe record for `network.allowedIPs` (not a catalogued domain doc).

## Source Files

- `src/sandbox/macos-sandbox-utils.ts` — `BROWSER_SYSCTL_READS` and the `allowBrowserProcess` block in `generateSandboxProfile`
- `src/sandbox/sandbox-config.ts` — `allowBrowserProcess` config schema
- `src/sandbox/sandbox-manager.ts` — per-call resolution of `allowBrowserProcess` from custom and global config
- `test/sandbox/macos-browser-sysctl.test.ts` — profile assertions and live `sysctlbyname` probes

## Evolution

### Allow Chrome's startup sysctl reads (2026-12-16)

**Why** — Even with `allowBrowserProcess`, agent-browser's Chrome aborted at launch inside the pi bash sandbox because the `kern.hv_vmm_present` read was denied.

**Decisions**

- Added `BROWSER_SYSCTL_READS`, emitted as an extra `sysctl-read` block only under `allowBrowserProcess`.
- Left out `kern.uuid` as a host fingerprint with no evidence of need.
