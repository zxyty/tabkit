// Wi-Fi：板子上跑的是乐鑫的闭源协议栈（固件里自带的），这里只模拟它下面的 MAC 硬件和「空中」的一台虚拟热点。
// 需要 tools/get-esp32c3.sh 取回的两个文件；没有就跳过。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { Esp32C3 } from '../src/soc.ts';
import { Repl } from '../src/repl.ts';
import { WifiAp } from '../../devices/src/wifi-ap.ts';

const dir = new URL('../../../out/esp32c3/', import.meta.url), have = existsSync(new URL('micropython.bin', dir)) && existsSync(new URL('esp32c3_rev3_rom.elf', dir));
const skip = !have && '没有固件和 ROM：先跑 tools/get-esp32c3.sh';
const rom = have ? readFileSync(new URL('esp32c3_rev3_rom.elf', dir)) : new Uint8Array(), fw = have ? readFileSync(new URL('micropython.bin', dir)) : new Uint8Array();

/** 一块板子 + 一台热点，空中直接连着 */
function bench(o: { ssid: string; channel?: number }) {
  const soc = new Esp32C3({ rom, flash: fw }), repl = new Repl(soc), ap = new WifiAp(o);
  ap.send = (f) => { soc.wifiRx(f, { channel: ap.channel }); };
  soc.onWifiTx = (f) => ap.receive(f);
  /** 执行一段代码，期间热点照常工作（发信标、应答） */
  const exec = (code: string, timeout = 10) => {
    repl.start(code); let out = ''; const end = soc.time + timeout;
    while (soc.time < end && (out.match(/\x04/g) ?? []).length < 2) { soc.run(0.001); ap.tick(soc.time); out += repl.take(); }
    const [o1 = '', err = ''] = out.split('\x04'); soc.run(0.002); repl.take();
    return { out: o1.replace(/\r\n/g, '\n').trim(), err: err.replace(/\r\n/g, '\n').trim() };
  };
  assert.ok(repl.boot());
  assert.equal(exec('import network, time\nw = network.WLAN(network.STA_IF)\nprint(w.active(True))').out, 'True');
  return { soc, repl, ap, exec };
}

test('扫描：板子在 11 个信道上各发一次探测请求，只有热点所在的信道有回应；结果里是热点的名字、地址、信道、信号强度', { skip }, () => {
  const b = bench({ ssid: 'Tabkit-Lab', channel: 6 }), t0 = b.soc.time, r = b.exec('print(w.scan())');
  assert.equal(r.err, ''); assert.equal(r.out, "[(b'Tabkit-Lab', b'\\x02TK\\x00\\x00\\x01', 6, -45, 0, False)]");
  assert.ok(b.soc.wifi.sent >= 11, `发了 ${b.soc.wifi.sent} 帧`);
  const probes = b.ap.log.filter((l) => l.dir === 'rx' && /探测请求/.test(l.what));
  assert.ok(probes.length >= 1 && probes.every((l) => /信道 6/.test(l.what)), '热点只听得到自己信道上的探测请求');
  console.log(`   扫描 ${(b.soc.time - t0).toFixed(2)} 秒，板子发 ${b.soc.wifi.sent} 帧、收 ${b.soc.wifi.received} 帧：${r.out}`);
});

test('连接：认证、关联、DHCP，板子拿到 192.168.4.2；换一个不存在的网络名就连不上', { skip }, () => {
  const b = bench({ ssid: 'Tabkit-Lab', channel: 6 });
  const wait = 'for i in range(80):\n    if w.isconnected(): break\n    time.sleep_ms(100)\n';
  const r = b.exec(`w.connect("Tabkit-Lab")\n${wait}print(w.isconnected(), w.ifconfig())`, 12);
  assert.equal(r.err, ''); assert.equal(r.out, "True ('192.168.4.2', '255.255.255.0', '192.168.4.1', '192.168.4.1')");
  const steps = b.ap.log.filter((l) => !/探测|ARP/.test(l.what)).map((l) => l.what);
  assert.deepEqual(steps.map((s) => s.slice(0, 4)), ['认证请求', '认证通过', '关联请求', '关联成功', 'DHCP', 'DHCP', 'DHCP', 'DHCP'], steps.join(' / '));
  for (const l of b.ap.log.filter((x) => !/探测/.test(x.what)).slice(0, 9)) console.log(`   ${l.t.toFixed(3)}s ${l.dir === 'rx' ? '板子→热点' : '热点→板子'}  ${l.what}`);

  const c = bench({ ssid: 'Tabkit-Lab', channel: 6 });
  const no = c.exec('w.connect("NoSuchNet")\nfor i in range(40):\n    if w.isconnected(): break\n    time.sleep_ms(100)\nprint(w.isconnected(), w.status() == network.STAT_NO_AP_FOUND)', 12);
  assert.equal(no.err, ''); assert.equal(no.out, 'False True');
  assert.equal(c.ap.station, null);
});
