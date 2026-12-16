import { describe, it, expect } from 'bun:test'
import { spawnSync } from 'node:child_process'
import {
  BROWSER_SYSCTL_READS,
  wrapCommandWithSandboxMacOS,
} from '../../src/sandbox/macos-sandbox-utils.js'
import { isMacOS } from '../helpers/platform.js'

// Chrome's main process aborts at startup when sysctlbyname("kern.hv_vmm_present")
// fails (base::mac::IsVirtualMachine PCHECK). allowBrowserProcess must grant it.

function wrap(command: string, allowBrowserProcess: boolean): string {
  return wrapCommandWithSandboxMacOS({
    command,
    needsNetworkRestriction: true,
    allowBrowserProcess,
    readConfig: undefined,
    writeConfig: undefined,
  })
}

// Nested sandbox_apply fails with EPERM when the test itself runs sandboxed.
const canSandbox =
  isMacOS &&
  spawnSync('/usr/bin/sandbox-exec', [
    '-p',
    '(version 1)(allow default)',
    'true',
  ]).status === 0

const probe = (name: string) =>
  `python3 -c "import ctypes,ctypes.util,os; l=ctypes.CDLL(ctypes.util.find_library('c'),use_errno=True); b=ctypes.create_string_buffer(64); n=ctypes.c_size_t(64); r=l.sysctlbyname(b'${name}',b,ctypes.byref(n),None,0); print('OK' if r==0 else 'ERR', ctypes.get_errno())"`

describe.if(isMacOS)('macOS allowBrowserProcess sysctl reads', () => {
  it('includes kern.hv_vmm_present in the browser sysctl set', () => {
    expect(BROWSER_SYSCTL_READS).toContain('kern.hv_vmm_present')
  })

  it('grants the browser sysctl reads when allowBrowserProcess is true', () => {
    const cmd = wrap('true', true)
    expect(cmd).toContain('(sysctl-name "kern.hv_vmm_present")')
    for (const name of BROWSER_SYSCTL_READS) {
      expect(cmd).toContain(`(sysctl-name "${name}")`)
    }
  })

  it('does not grant them when allowBrowserProcess is false', () => {
    const cmd = wrap('true', false)
    for (const name of BROWSER_SYSCTL_READS) {
      expect(cmd).not.toContain(`(sysctl-name "${name}")`)
    }
  })

  it('grants read only, never write', () => {
    const cmd = wrap('true', true)
    // Every sysctl-write block runs from its opener to the next line that is
    // a lone ')'. None of the browser names may appear inside one.
    const lines = cmd.split('\n')
    let writeBlocks = 0
    for (let i = 0; i < lines.length; i++) {
      if (!lines[i].includes('sysctl-write')) continue
      writeBlocks++
      for (let j = i; j < lines.length && lines[j].trim() !== ')'; j++) {
        for (const name of BROWSER_SYSCTL_READS) {
          expect(lines[j]).not.toContain(`"${name}"`)
        }
      }
    }
    expect(writeBlocks).toBeGreaterThan(0)
  })

  describe.if(canSandbox)('live sysctlbyname under sandbox-exec', () => {
    it.each([...BROWSER_SYSCTL_READS])(
      '%s readable with allowBrowserProcess',
      name => {
        const r = spawnSync(wrap(probe(name), true), {
          shell: true,
          encoding: 'utf8',
          timeout: 10000,
        })
        expect(r.stdout.trim()).toBe('OK 0')
      },
    )

    it('kern.hv_vmm_present denied without allowBrowserProcess', () => {
      const r = spawnSync(wrap(probe('kern.hv_vmm_present'), false), {
        shell: true,
        encoding: 'utf8',
        timeout: 10000,
      })
      expect(r.stdout.trim()).toBe('ERR 1')
    })
  })
})
