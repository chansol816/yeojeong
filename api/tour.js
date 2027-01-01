const BASE = 'https://apis.data.go.kr/B551011/KorService2/';
async function call(op, extra) {
  const p = new URLSearchParams({ serviceKey: process.env.TOUR_API_KEY, MobileOS: 'ETC', MobileApp: 'yeojeong', _type: 'json', numOfRows: 30, ...extra });
  const j = await (await fetch(BASE + op + '?' + p)).json();
  return j.response.body.items?.item || [];
}
module.exports = async (req, res) => {
  const { city = '', spot = '', type = '12' } = req.query;
  if (!process.env.TOUR_API_KEY) return res.status(503).json([]);
  if (!city || !spot || city.length > 20 || spot.length > 30 || !['12', '39'].includes(type)) return res.status(400).json([]);
  try {
    // 대표 명소의 좌표를 찾아 반경 20km를 조회
    const hit = (await call('searchKeyword2', { keyword: spot })).find(i => (i.addr1 || '').includes(city));
    const items = hit
      ? await call('locationBasedList2', { mapX: hit.mapx, mapY: hit.mapy, radius: 20000, contentTypeId: type, arrange: 'Q' })
      : await call('searchKeyword2', { keyword: city, contentTypeId: type, arrange: 'Q' });
    res.setHeader('Cache-Control', 's-maxage=86400');
    res.json(items.map(i => ({ n: i.title, img: (i.firstimage || '').replace('http:', 'https:') })));
  } catch (e) {
    console.error(e.message);
    res.status(502).json([]);
  }
};
