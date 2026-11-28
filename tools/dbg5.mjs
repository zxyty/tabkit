import { readFileSync, readdirSync } from 'node:fs';
import { runScenario } from '../packages/lessons-sdk/src/index.ts';
const read = (p) => readFileSync(p, 'utf8');
const defs = Object.fromEntries(readdirSync('parts').map((d) => [d, JSON.parse(read(`parts/${d}/part.json`))]));
const lesson = JSON.parse(read('lessons/07-esp32-sensor/lesson.json')), d = JSON.parse(read('lessons/07-esp32-sensor/start.json'));
const router = d.parts.find((p) => p.type === 'wifi-router').id;
const mode = process.argv[2];
const code = `import network, time, socket, requests
wlan = network.WLAN(network.STA_IF); wlan.active(True); wlan.connect('Tabkit-Lab')
t0 = time.ticks_ms()
while not wlan.isconnected() and time.ticks_diff(time.ticks_ms(), t0) < 8000:
    time.sleep_ms(100)
print('connected', wlan.isconnected(), time.ticks_diff(time.ticks_ms(), t0))
while True:
    a = time.ticks_ms()
    try:
        ${mode === 'requests' ? "r = requests.post('http://192.168.4.1/report', data='soil=40'); print('status', r.status_code); r.close()" : "s = socket.socket(); s.settimeout(0.5); s.connect(('192.168.4.1', 80)); s.send(b'POST /report HTTP/1.0\\r\\nContent-Length: 7\\r\\n\\r\\nsoil=40'); print('reply', s.recv(40)[:15]); s.close()"}
    except Exception as e:
        print('failed', repr(e))
    print('took', time.ticks_diff(time.ticks_ms(), a), 'link', wlan.isconnected())
    time.sleep(1)
`;
const t0 = Date.now();
const r = runScenario({ lesson, scenario: { run: 14, steps: [{ at: 4, router, power: 'off' }], expect: [] }, diagram: d, defs, firmware: { rom: new Uint8Array(readFileSync('out/esp32c3/esp32c3_rev3_rom.elf')), flash: new Uint8Array(readFileSync('out/esp32c3/micropython.bin')), code, source: code, file: 'main.py' } });
console.log(mode, 'bootSeconds', r.bootSeconds, 'wall', Date.now() - t0, 'ms');
console.log(r.serial.map((s) => s.t.toFixed(2) + ' ' + s.text).join('\n').slice(0, 2200));
console.log('gateway posts at', r.events.filter((e) => e.kind === 'wifi' && e.code === 'http-200').map((e) => e.t.toFixed(1)).join(' '));
