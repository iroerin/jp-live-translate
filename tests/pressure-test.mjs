// Simulate resource headroom without exhausting the user's PC.
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { chooseDevice, memoryPressure } from '../local-resources.js'
import { SakuraService } from '../translator.js'

const ok = { commit: 20000, ram: 5400, vram: 7200 }
assert.equal(chooseDevice(ok), 'cuda')
assert.equal(chooseDevice({ ...ok, vram: 1700 }), 'cpu')
assert.equal(chooseDevice({ ...ok, commit: 6800 }), 'cpu')
assert.equal(chooseDevice({ ...ok, ram: 240 }), 'paused')
// Profile-specific thresholds: Hunyuan only needs CPU, while Qwen keeps more
// headroom and Sakura may use CUDA sooner on a 16 GB machine.
assert.equal(chooseDevice({ commit: 2500, ram: 1500, vram: 0 }, false, 'hy'), 'paused')
assert.equal(chooseDevice({ commit: 2600, ram: 2000, vram: 0 }, false, 'hy'), 'cpu')
assert.equal(chooseDevice({ commit: 5200, ram: 4096, vram: 8000 }, false, 'qwen'), 'cuda')
assert.equal(chooseDevice({ commit: 7500, ram: 4096, vram: 8000 }, false, 'sakura'), 'cuda')
assert.equal(chooseDevice({ commit: 7500, ram: 4096, vram: 4800 }, false, 'sakura'), 'cpu')
assert.equal(chooseDevice({ commit: 7500, ram: 2000, vram: 4800 }, false, 'sakura'), 'paused')
assert.equal(chooseDevice({ commit: 3000, ram: 4096, vram: 8000 }, false, 'sakura'), 'paused')
assert.equal(memoryPressure({ ...ok, commit: 3400 }, 'cuda'), 'cpu')
assert.equal(memoryPressure({ ...ok, commit: 1500 }, 'cuda'), 'paused')
assert.equal(memoryPressure({ ...ok, commit: 1100 }, 'cpu'), 'paused')
assert.equal(memoryPressure({ ...ok, vram: 400 }, 'cpu'), '')
assert.equal(memoryPressure({ ...ok, vram: 900 }, 'cuda'), 'cpu')
const delayed = new SakuraService({ monitor: {
  sample: async () => { await delay(90); return ok },
  close() {}, watch() { assert.fail('late process started after disposal') },
}})
const planned = delayed.start()
await delay(15)
delayed.dispose()
assert.equal(await planned, false)
assert.equal(delayed.child, null)
assert.equal(delayed.phase, 'off')
console.log('Device thresholds and cancellation PASS')
if (process.argv.includes('--live')) {
  const service = new SakuraService()
  try {
    assert.equal(await service.start(), true, service.message)
    assert.equal(service.device, 'cuda')
    assert.ok(service.monitor.latest?.commit > 0)
    const first = service.child
    console.log('GPU', await service.translate('初見さん、いらっしゃい！'))
    service._checkMemory({ ...ok, vram: 340 })
    assert.equal(service.child, first, 'one GPU spike must not interrupt the translation')
    service._checkMemory({ ...ok, vram: 340 })
    assert.equal(service.child, null)
    await service.exiting
    assert.ok(first.exitCode !== null || first.signalCode !== null)
    console.log('VRAM pressure released GPU server')
    assert.ok(await service.start(), service.message)
    assert.equal(service.device, 'cpu')
    const output = await service.translate('みんな、今日の配信もありがとう。')
    console.log('CPU', output)
    assert.match(output, /[\u4e00-\u9fff]/)
    service._checkMemory({ ...ok, commit: 1200 })
    assert.equal(service.phase, 'paused')
    assert.equal(service.child, null)
    assert.equal(await service.start(), false, 'should respect cooldown')
    await service.exiting
    console.log('GPU → CPU → paused PASS')
  } finally { service.dispose() }
}
