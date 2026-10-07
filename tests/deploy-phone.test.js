import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, copyFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const root = fileURLToPath(new URL('../', import.meta.url));
const fixtures = [];
afterEach(() => fixtures.splice(0).forEach(path => rmSync(path, { recursive: true, force: true })));
function fixture({ stalledInstall = false, secondDevice = false } = {}) {
    const path = mkdtempSync(join(tmpdir(), 'meditation-deploy-')); fixtures.push(path);
    for (const dir of ['scripts', 'sdk/platform-tools', 'android/app/build/outputs/apk/debug', 'node_modules/vite/bin', 'node_modules/@capacitor/cli/bin']) mkdirSync(join(path, dir), { recursive: true });
    copyFileSync(join(root, 'deploy-phone.sh'), join(path, 'deploy-phone.sh'));
    for (const helper of ['with-timeout.pl']) if (existsSync(join(root, 'scripts', helper))) copyFileSync(join(root, 'scripts', helper), join(path, 'scripts', helper));
    writeFileSync(join(path, 'scripts/generate-gong.mjs'), "console.log('GENERATED GONGS');\n");
    writeFileSync(join(path, 'node_modules/vite/bin/vite.js'), "console.log('VITE BUILD');\n");
    writeFileSync(join(path, 'node_modules/@capacitor/cli/bin/capacitor'), "console.log('CAPACITOR SYNC');\n");
    writeFileSync(join(path, 'android/gradlew'), '#!/bin/bash\necho "GRADLE BUILD"\n', { mode: 0o755 });
    writeFileSync(join(path, 'android/app/build/outputs/apk/debug/app-debug.apk'), 'fixture');
    writeFileSync(join(path, 'sdk/platform-tools/adb'), `#!/bin/bash
if [[ "$1" == devices ]]; then printf 'List of devices attached\\ntest-phone\\tdevice\\n${secondDevice ? 'emulator-777\\tdevice\\n' : ''}'; exit 0; fi
shift 2
case "$1" in
 install) echo 'Performing Streamed Install'; ${stalledInstall ? 'exec /bin/sleep 60' : "echo Success"} ;;
 shell) ${secondDevice ? 'if [[ "$2" != -n ]]; then cat >/dev/null; fi;' : ''} echo 'DEVICE SHELL OK' ;;
esac
`, { mode: 0o755 });
    return path;
}
function run(path, args = [], extraEnv = {}, onOutput = () => {}, input = '\n') {
    return new Promise((resolve, reject) => {
        const child = spawn('/bin/bash', [join(path, 'deploy-phone.sh'), ...args], {
            cwd: path, detached: true, env: { ...process.env, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', ANDROID_HOME: join(path, 'sdk'), MEDITATION_NODE: process.execPath, ...extraEnv },
        });
        let output = '';
        const timer = setTimeout(() => { process.kill(-child.pid, 'SIGKILL'); }, 5000);
        for (const stream of [child.stdout, child.stderr]) stream.on('data', data => { output += data; onOutput(output); });
        child.on('error', reject);
        child.on('close', code => { clearTimeout(timer); resolve({ code, output }); });
        child.stdin.end(input);
    });
}
describe('phone deployment CLI', () => {
    it('builds with local CLIs and an available Node runtime when npm is absent from PATH', async () => {
        const { code, output } = await run(fixture());
        expect(output).toContain('GENERATED GONGS');
        expect(output).toContain('VITE BUILD');
        expect(output).toContain('CAPACITOR SYNC');
        expect(output).toContain('GRADLE BUILD');
        expect(code).toBe(0);
    });
    it('prints installation progress before a stalled device command times out', async () => {
        let progressBeforeTimeout = false;
        const { code, output } = await run(fixture({ stalledInstall: true }), ['--skip-build'], { ADB_INSTALL_TIMEOUT_SECONDS: '1' }, text => {
            if (text.includes('Performing Streamed Install') && !text.includes('timed out')) progressBeforeTimeout = true;
        });
        expect(progressBeforeTimeout).toBe(true);
        expect(output).toContain('timed out');
        expect(output).toContain('APK installation');
        expect(code).not.toBe(0);
        expect(code).not.toBeNull();
    }, 7000);
    it('installs the existing APK without invoking any build tool', async () => {
        const { code, output } = await run(fixture(), ['--skip-build']);
        expect(code).toBe(0);
        expect(output).toContain('Success');
        expect(output).not.toContain('VITE BUILD');
        expect(output).not.toContain('GENERATED GONGS');
    });
    it('preserves the selection input while querying device models', async () => {
        const { code, output } = await run(fixture({ secondDevice: true }), ['--skip-build'], {}, () => {}, '\n2\n');
        expect(output).toContain('Target: emulator-777');
        expect(code).toBe(0);
    });
});
