(() => {
  const assets = [
    { id: 'btc', color: '#17574e', dash: '' },
    { id: 'eth', color: '#425493', dash: '7 3' },
    { id: 'xrp', color: '#9a5034', dash: '2 3' },
    { id: 'ltc', color: '#704375', dash: '9 3 2 3' }
  ];
  const timeseries = 'https://community-api.coinmetrics.io/v4/timeseries/asset-metrics';
  const firstYear = 2013;
  const start = Date.UTC(firstYear, 0, 1);
  const oneDay = 86400000;
  const svgNS = 'http://www.w3.org/2000/svg';
  const chart = document.querySelector('#market-chart');
  const slider = document.querySelector('#market-date');
  const status = document.querySelector('#market-status');
  const detail = document.querySelector('#market-detail');
  const refresh = document.querySelector('#refresh-market');
  const toggles = [...document.querySelectorAll('.market-toggles input')];
  const priceFormat = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
  const smallPriceFormat = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 5 });
  const daily = new Map(assets.map(({ id }) => [
    id, new Map((courseCryptoSnapshot.series[id] ?? []).map(([time, price]) => [Date.parse(time), price]))
  ]));
  const reference = new Map();
  let dates = [];
  let lines = new Map();
  let cursor;
  let plot;

  function svgElement(tag, attributes = {}, content = '') {
    const element = document.createElementNS(svgNS, tag);
    for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
    if (content) element.textContent = content;
    return element;
  }

  function observations(data, metric) {
    return data.flatMap(({ asset, time, [metric]: amount }) => {
      const stamp = Date.parse(time);
      const price = Number(amount);
      return daily.has(asset) && Number.isFinite(stamp) && Number.isFinite(price) && price > 0
        ? [{ asset, stamp, price }]
        : [];
    });
  }

  async function readMetric(params) {
    const signal = AbortSignal.timeout(12000);
    let nextUrl = `${timeseries}?${new URLSearchParams(params)}`;
    const data = [];
    do {
      const response = await fetch(nextUrl, { signal, cache: 'no-cache' });
      if (!response.ok) throw new Error(`Coin Metrics HTTP ${response.status}`);
      const page = await response.json();
      if (!Array.isArray(page.data)) throw new Error('Invalid Coin Metrics response');
      data.push(...page.data);
      nextUrl = page.next_page_url?.startsWith(`${timeseries}?`) ? page.next_page_url : null;
    } while (nextUrl);
    return observations(data, params.metrics);
  }

  async function readLatestRates(symbols) {
    const query = {
      assets: symbols, metrics: 'ReferenceRateUSD', page_size: '600',
      start_time: new Date(Date.now() - 2 * 3600000).toISOString()
    };
    const results = await Promise.allSettled([
      readMetric({ ...query, frequency: '1m' }),
      readMetric({ ...query, frequency: '1h' })
    ]);
    if (results.every(result => result.status === 'rejected')) throw results[0].reason;
    return results.flatMap((result, i) => result.status === 'fulfilled'
      ? result.value.map(rate => ({ ...rate, frequency: i === 0 ? '分钟' : '小时' }))
      : []);
  }

  function weeklyPoints(values) {
    const sorted = [...values].sort(([a], [b]) => a - b);
    return sorted.filter(([stamp], i) =>
      Math.round((stamp - start) / oneDay) % 7 === 0 || i === 0 || i === sorted.length - 1
    );
  }

  function dataFor(id) {
    const series = weeklyPoints(daily.get(id));
    const latest = reference.get(id);
    if (latest && latest.stamp > (series.at(-1)?.[0] ?? 0)) series.push([latest.stamp, latest.price]);
    return series;
  }

  function render(selectLatest = false) {
    const selected = toggles.filter(toggle => toggle.checked).map(toggle => toggle.value);
    const previous = dates[Number(slider.value)];
    lines = new Map(assets.filter(({ id }) => selected.includes(id)).map(({ id }) => [id, dataFor(id)]));
    dates = [...new Set([...lines.values()].flatMap(points => points.map(([date]) => date)))].sort((a, b) => a - b);
    chart.replaceChildren();
    if (!dates.length) {
      slider.disabled = true;
      detail.textContent = '选择至少一项资产以显示走势。';
      return;
    }

    const w = Math.max(300, chart.clientWidth || 920);
    const h = w < 540 ? 256 : 310;
    const left = 54;
    const right = w - 13;
    const top = 14;
    const bottom = h - 27;
    const end = Math.max(Date.now(), dates.at(-1));
    const prices = [...lines.values()].flatMap(points => points.map(([, value]) => value));
    const peak = Math.max(...prices);
    const magnitude = 10 ** Math.floor(Math.log10(peak / 5));
    const tick = [1, 2, 2.5, 5, 10].map(factor => factor * magnitude).find(value => value >= peak / 5);
    const tickCount = Math.ceil(peak / tick);
    const max = tick * tickCount;
    const x = date => left + (right - left) * (date - start) / (end - start);
    const y = value => bottom - (bottom - top) * value / max;
    plot = { left, right, end, x };
    const svg = svgElement('svg', { viewBox: `0 0 ${w} ${h}`, role: 'img', 'aria-label': chart.getAttribute('aria-label') });
    svg.append(svgElement('title', {}, '加密资产历史价格（美元线性轴）'));
    for (let i = 0; i <= tickCount; i++) {
      const value = i * tick;
      const label = value >= 1000000 ? `$${value / 1000000}m`
        : value >= 1000 ? `$${value / 1000}k` : `$${value.toLocaleString('en-US', { maximumFractionDigits: 8 })}`;
      svg.append(
        svgElement('line', { x1: left, x2: right, y1: y(value), y2: y(value), stroke: '#d0d9d0' }),
        svgElement('text', { x: left - 5, y: y(value) + 4, 'text-anchor': 'end' }, label)
      );
    }
    const tickInterval = w < 540 ? 3 : 2;
    for (let year = firstYear; Date.UTC(year, 0, 1) <= end; year += tickInterval) {
      const position = x(Date.UTC(year, 0, 1));
      svg.append(
        svgElement('line', { x1: position, x2: position, y1: top, y2: bottom, stroke: '#d0d9d0' }),
        svgElement('text', { x: Math.min(position, right - 14), y: bottom + 17, 'text-anchor': 'middle' }, String(year))
      );
    }
    for (const { id, color, dash } of assets) {
      const points = lines.get(id);
      if (!points?.length) continue;
      const path = points.map(([date, value], i) =>
        `${i ? 'L' : 'M'}${x(date).toFixed(2)} ${y(value).toFixed(2)}`
      ).join(' ');
      svg.append(svgElement('path', { d: path, fill: 'none', stroke: color, 'stroke-width': 2, 'stroke-dasharray': dash }));
    }
    cursor = svgElement('line', { y1: top, y2: bottom, class: 'market-cursor' });
    svg.append(cursor);
    svg.addEventListener('pointermove', event => {
      const point = svg.createSVGPoint();
      point.x = event.clientX;
      point.y = event.clientY;
      const matrix = svg.getScreenCTM();
      if (!matrix) return;
      const local = point.matrixTransform(matrix.inverse());
      const fraction = Math.max(0, Math.min(1, (local.x - plot.left) / (plot.right - plot.left)));
      inspect(nearestDate(start + fraction * (plot.end - start)));
    });
    chart.append(svg);
    slider.min = 0;
    slider.max = dates.length - 1;
    slider.disabled = false;
    inspect(selectLatest || !previous ? dates.length - 1 : nearestDate(previous));
  }

  function nearestDate(stamp) {
    const index = dates.findIndex(date => date >= stamp);
    if (index < 0) return dates.length - 1;
    if (index === 0) return 0;
    return stamp - dates[index - 1] < dates[index] - stamp ? index - 1 : index;
  }

  function inspect(index) {
    if (!dates.length) return;
    slider.value = index;
    const stamp = dates[index];
    const date = new Date(stamp).toISOString();
    const values = [];
    for (const [id, points] of lines) {
      const match = points.findLast(([time]) => time <= stamp);
      if (!match) continue;
      const lag = match[0] === stamp ? '' : `（${new Date(match[0]).toISOString().slice(0, 10)}）`;
      const formatter = match[1] < 1 ? smallPriceFormat : priceFormat;
      values.push(`${id.toUpperCase()} ${formatter.format(match[1])}${lag}`);
    }
    const isReference = [...reference.values()].some(rate => rate.stamp === stamp);
    const label = date.endsWith('T00:00:00.000Z') && !isReference
      ? date.slice(0, 10) : date.slice(0, 16).replace('T', ' ') + ' UTC';
    detail.textContent = [label, ...values].join(' · ');
    slider.setAttribute('aria-valuetext', label);
    const position = plot.x(stamp);
    cursor.setAttribute('x1', position);
    cursor.setAttribute('x2', position);
  }

  function showStatus(updated, results) {
    const end = [...daily.values()].flatMap(values => [...values.keys()]).reduce((a, b) => Math.max(a, b), start);
    const dailyDate = new Date(end).toISOString().slice(0, 10);
    const rates = [...reference.values()];
    const latest = rates.sort((a, b) => b.stamp - a.stamp)[0];
    const rateDate = latest ? new Date(latest.stamp).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : '暂无';
    const succeeded = results.filter(result => result.status === 'fulfilled' && result.value.length).length;
    const message = succeeded === 2 ? '已从 Coin Metrics 更新'
      : succeeded === 1 ? '部分在线数据可用'
        : updated ? '暂时无法联网，保留已加载数据' : '在线数据暂不可用，显示随课快照';
    const coverage = latest && rates.length < assets.length ? `（${rates.length}/${assets.length} 项）` : '';
    status.textContent = `${message} · 日价至 ${dailyDate} · 最近${latest?.frequency ?? ''}参考价 ${rateDate}${coverage}`;
  }

  async function update() {
    refresh.disabled = true;
    status.textContent = `正在更新价格 · 日价快照至 ${courseCryptoSnapshot.asOf}`;
    const symbols = assets.map(({ id }) => id).join(',');
    const results = await Promise.allSettled([
      readMetric({
        assets: symbols, metrics: 'PriceUSD', frequency: '1d', start_time: courseCryptoSnapshot.asOf,
        paging_from: 'start', page_size: '10000'
      }),
      readLatestRates(symbols)
    ]);
    const [days, rates] = results;
    if (days.status === 'fulfilled') {
      for (const { asset, stamp, price } of days.value) daily.get(asset).set(stamp, price);
    }
    if (rates.status === 'fulfilled') {
      for (const rate of rates.value) {
        const previous = reference.get(rate.asset);
        if (!previous || rate.stamp > previous.stamp
            || (rate.stamp === previous.stamp && rate.frequency === '分钟')) reference.set(rate.asset, rate);
      }
    }
    showStatus(refresh.dataset.updated === 'true', results);
    if (results.some(result => result.status === 'fulfilled' && result.value.length)) refresh.dataset.updated = 'true';
    refresh.disabled = false;
    render(true);
  }

  toggles.forEach(toggle => toggle.addEventListener('change', () => render()));
  slider.addEventListener('input', () => inspect(Number(slider.value)));
  refresh.addEventListener('click', update);
  let chartWidth = 0;
  new ResizeObserver(entries => {
    const width = Math.round(entries[0].contentRect.width);
    if (width && width !== chartWidth) {
      chartWidth = width;
      render();
    }
  }).observe(chart);
  render(true);
  update();
})();
