// Offline NetEase fixture for desktop host tests. Only the two music hosts are
// intercepted; every other request (including the local mock API) passes through.
const original = globalThis.fetch.bind(globalThis)
const lrc = '[00:00]次は第1番です\n[00:02]次は第2番です\n[00:04]次は第3番です\n[00:06]次は第4番です\n[00:08]次は第5番です\n[00:10]次は第6番です'
const zh = '[00:00]下一站是第1站。\n[00:02]下一站是第2站。\n[00:04]下一站是第3站。\n[00:06]下一站是第4站。\n[00:08]下一站是第5站。\n[00:10]下一站是第6站。'
const secondLrc = '[00:00]二つ目のテストです\n[00:04]最後のテストです'
const secondZh = '[00:00]这是第二个测试。\n[00:04]这是最后一个测试。'
const songs = {
  'テスト案内': { name: 'テスト案内', id: '4242', dt: 18000, artists: [{ name: '試験用' }] },
  '別のテスト': { name: '別のテスト', id: '4343', dt: 12000, artists: [{ name: '試験用' }] },
}
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(typeof input === 'string' ? input : input.url)
  if (['music.163.com', 'interface.music.163.com'].includes(url.hostname)) {
    const form = Object.fromEntries(init.body || [])
    if (url.pathname === '/api/search/get/web') {
      const key = Object.keys(songs).find(title => String(form.s || '').includes(title))
      return Response.json({ code: 200, result: { songs: key ? [songs[key]] : [] } })
    }
    if (url.pathname === '/api/song/lyric') {
      if (form.id === '4242') return Response.json({ code: 200, lrc: { lyric: lrc }, tlyric: { lyric: zh } })
      if (form.id === '4343') return Response.json({ code: 200, lrc: { lyric: secondLrc }, tlyric: { lyric: secondZh } })
      return Response.json({ code: 200, nolyric: true })
    }
    if (url.pathname === '/api/music/audio/match') {
      return Response.json({ code: 200, data: { result: [{ song: songs['テスト案内'] }] } })
    }
    return Response.json({ code: 404 })
  }
  return original(input, init)
}
