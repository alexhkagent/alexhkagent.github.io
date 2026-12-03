(() => {
  const assets = [
    { id: 'btc', color: '#17574e', dash: '' },
    { id: 'eth', color: '#425493', dash: '7 3' },
    { id: 'xrp', color: '#9a5034', dash: '2 3' },
    { id: 'ltc', color: '#704375', dash: '9 3 2 3' }
  ];
  const timeseries = 'https://community-api.coinmetrics.io/v4/timeseries/asset-metrics';
  const earliest = Date.UTC(2012, 0, 1);
  const oneDay = 86400000;
  const svgNS = 'http://www.w3.org/2000/svg';
  const chart = document.querySelector('#market-chart');
  const slider = document.querySelector('#market-date');
  const startInput = document.querySelector('#market-start');
  const endInput = document.querySelector('#market-end');
  const scaleInput = document.querySelector('#market-scale');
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
  let from = earliest;
  let through = 0;

  const dateText = timestamp => new Date(timestamp).toISOString().slice(0, 10);

  function syncDateLimits() {
    const today = dateText(Date.now());
    if (!through || endInput.value === endInput.max) through = Date.parse(today);
    startInput.max = today;
    endInput.max = today;
    startInput.value = dateText(from);
    endInput.value = dateText(through);
  }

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

  function changeRange(event) {
    const input = event.currentTarget;
    const today = Date.parse(input.max);
    if (Number.isFinite(input.valueAsNumber)) {
      const value = Math.max(earliest, Math.min(today, input.valueAsNumber));
      if (input === startInput) {
        from = value;
        through = Math.max(from, through);
      } else {
        through = value;
        from = Math.min(from, through);
      }
    }
    startInput.value = dateText(from);
    endInput.value = dateText(through);
    render();
  }

  function dataFor(id, end) {
    const inRange = stamp => stamp >= from && stamp <= end;
    const sorted = [...daily.get(id)].filter(([stamp]) => inRange(stamp)).sort(([a], [b]) => a - b);
    const series = end - from <= 730 * oneDay ? sorted : sorted.filter(([stamp], i) =>
      ((stamp - earliest) / oneDay) % 7 === 0 || i === 0 || i === sorted.length - 1
    );
    const latest = reference.get(id);
    if (latest && inRange(latest.stamp) && latest.stamp > (series.at(-1)?.[0] ?? 0)) {
      series.push([latest.stamp, latest.price]);
    }
    return series;
  }

  function priceAxis(prices, logarithmic) {
    const peak = Math.max(...prices);
    if (logarithmic) {
      const min = Math.floor(Math.log10(Math.min(...prices)));
      const max = Math.max(min + 1, Math.ceil(Math.log10(peak)));
      const step = Math.max(1, Math.ceil((max - min) / 7));
      const ticks = [];
      for (let power = min; power < max; power += step) ticks.push(10 ** power);
      ticks.push(10 ** max);
      return { ticks, fraction: price => (Math.log10(price) - min) / (max - min) };
    }
    const magnitude = 10 ** Math.floor(Math.log10(peak / 5));
    const tick = [1, 2, 2.5, 5, 10].map(factor => factor * magnitude).find(value => value >= peak / 5);
    const count = Math.ceil(peak / tick);
    return { ticks: Array.from({ length: count + 1 }, (_, i) => i * tick), fraction: price => price / (tick * count) };
  }

  function render(selectLatest = false) {
    const selected = toggles.filter(toggle => toggle.checked).map(toggle => toggle.value);
    const previous = dates[Number(slider.value)];
    const end = through + oneDay - 1;
    lines = new Map(selected.map(id => [id, dataFor(id, end)]));
    dates = [...new Set([...lines.values()].flatMap(points => points.map(([date]) => date)))].sort((a, b) => a - b);
    chart.replaceChildren();
    if (!dates.length) {
      slider.disabled = true;
      detail.textContent = selected.length ? '所选区间暂无这些资产的价格数据。' : '选择至少一项资产以显示走势。';
      return;
    }

    const w = Math.max(300, chart.clientWidth || 920);
    const h = w < 540 ? 256 : 310;
    const left = 54;
    const right = w - 13;
    const top = 14;
    const bottom = h - 27;
    const span = Math.max(through, dates.at(-1), from + oneDay) - from;
    const logarithmic = scaleInput.value === 'log';
    const prices = [...lines.values()].flatMap(points => points.map(([, value]) => value));
    const axis = priceAxis(prices, logarithmic);
    const x = date => left + (right - left) * (date - from) / span;
    const y = value => bottom - (bottom - top) * axis.fraction(value);
    plot = { left, right, x };
    const title = `${dateText(from)} 至 ${dateText(through)}，${selected.join('、').toUpperCase()} 美元价格（${logarithmic ? '对数' : '线性'}轴）`;
    const svg = svgElement('svg', { viewBox: `0 0 ${w} ${h}`, role: 'img', 'aria-label': title });
    svg.append(svgElement('title', {}, title));
    for (const value of axis.ticks) {
      const label = value >= 1000000 ? `$${value / 1000000}m`
        : value >= 1000 ? `$${value / 1000}k` : `$${value.toLocaleString('en-US', { maximumFractionDigits: 8 })}`;
      svg.append(
        svgElement('line', { x1: left, x2: right, y1: y(value), y2: y(value), stroke: '#d0d9d0' }),
        svgElement('text', { x: left - 5, y: y(value) + 4, 'text-anchor': 'end' }, label)
      );
    }
    const tickCount = Math.min(w < 540 ? 3 : 6, Math.round((through - from) / oneDay));
    for (let i = 0; i <= tickCount; i++) {
      const day = tickCount ? from + Math.round(((through - from) / oneDay) * i / tickCount) * oneDay : from;
      const position = x(day);
      const label = dateText(day).slice(0, span > 730 * oneDay ? 7 : 10);
      svg.append(
        svgElement('line', { x1: position, x2: position, y1: top, y2: bottom, stroke: '#d0d9d0' }),
        svgElement('text', { x: position, y: bottom + 17, 'text-anchor': i === 0 ? 'start' : i === tickCount ? 'end' : 'middle' }, label)
      );
    }
    for (const { id, color, dash } of assets) {
      const points = lines.get(id);
      if (!points?.length) continue;
      if (points.length === 1) {
        const [[stamp, price]] = points;
        svg.append(svgElement('circle', { cx: x(stamp), cy: y(price), r: 3, fill: color }));
        continue;
      }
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
      inspect(nearestDate(from + fraction * span));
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
    const end = [...daily.values()].flatMap(values => [...values.keys()]).reduce((a, b) => Math.max(a, b), earliest);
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
    syncDateLimits();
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
  startInput.addEventListener('change', changeRange);
  endInput.addEventListener('change', changeRange);
  scaleInput.addEventListener('change', () => render());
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
  syncDateLimits();
  render(true);
  update();
})();
