(() => {
  const stage = document.querySelector('.stage');
  const encoder = new TextEncoder();
  const hex = bytes => Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
  const sha256 = value => crypto.subtle.digest('SHA-256', typeof value === 'string' ? encoder.encode(value) : value);

  function mountSequence(root, frames, render) {
    const controls = root.querySelector('[data-controls]');
    const button = (label, action) => {
      const element = document.createElement('button');
      element.className = 'button';
      element.type = 'button';
      element.textContent = label;
      element.addEventListener('click', action);
      controls.append(element);
      return element;
    };
    let index = 0;
    let timer;
    let revision = 0;
    const play = button('播放演示', toggle);
    play.classList.add('primary');
    const back = button('上一步', () => seek(index - 1));
    const next = button('下一步', () => seek(index + 1));
    button('重置', () => seek(0));
    const counter = document.createElement('span');
    counter.className = 'meta';
    controls.append(counter);

    function stop() {
      clearInterval(timer);
      timer = undefined;
      play.textContent = '播放演示';
    }

    function show(position) {
      index = position;
      const currentRevision = ++revision;
      const caption = root.querySelector('[data-caption]');
      caption.textContent = frames[index].caption;
      const isCurrent = () => currentRevision === revision;
      Promise.resolve().then(() => render(frames[index], index, isCurrent)).catch(() => {
        if (isCurrent()) caption.textContent = '本浏览器未能完成密码运算。请用支持 Web Crypto 的 HTTPS 或本地预览环境。';
      });
      back.disabled = index === 0;
      next.disabled = index === frames.length - 1;
      counter.textContent = `${index + 1} / ${frames.length}`;
      if (next.disabled) stop();
    }

    function seek(position) {
      stop();
      show(position);
    }

    function toggle() {
      if (timer !== undefined) {
        stop();
        return;
      }
      if (index === frames.length - 1) show(0);
      play.textContent = '暂停';
      timer = setInterval(() => show(index + 1), 2300);
    }

    stage.addEventListener('slidechange', () => {
      if (root.closest('.slide').hidden) stop();
    });
    show(0);
    return { reset: () => seek(0) };
  }

  function renderPath(root, labels, active) {
    const path = root.querySelector('[data-path]');
    const steps = labels.map((label, index) => {
      const step = document.createElement('span');
      step.textContent = label;
      if (active === index) step.setAttribute('aria-current', 'step');
      return step;
    });
    path.replaceChildren(...steps);
  }

  const tcp = document.querySelector('[data-tcp]');
  const routeMap = tcp.querySelector('[data-routes]');
  const packetSymbols = ['①', '②', '③'];
  const prefix = {
    1: '203.0.113.0/24',
    2: '203.0.113.42/32',
    3: '203.0.113.0/25',
    4: '203.0.113.0/24'
  };
  const tcpFrames = [];
  let topology;

  function makeTopology(lengths) {
    topology = Object.fromEntries(['A', 'B', 'C'].map((route, i) => [
      route, Array.from({ length: lengths[i] }, (_, hop) => `R-${route}${hop + 1}`)
    ]));
    const frames = [{
      router: '发送端 · TCP',
      detail: '给 203.0.113.42 发送三个片段。发送端为数据分段、编号并封装 IP 数据包。',
      caption: '使用「下一步」逐跳观察。路径 C 会在链路故障后出现。'
    }];
    const hopFrames = (route, packet, buffer, { failed = false, backup = false, failure = false, caption } = {}) => {
      const path = topology[route];
      path.forEach((router, hop) => {
        const final = hop === path.length - 1;
        const dropped = failed && final;
        const next = path[hop + 1] ?? '接收端';
        const match = final ? prefix[2] : prefix[hop === 0 ? 1 : 3];
        const routeAction = final
          ? `匹配 ${match}，按直连邻居信息向接收端发送新链路帧。`
          : `匹配 ${match}，选择下一跳 ${next}，重新封装链路帧。`;
        frames.push({
          route, hop, packet, buffer, backup, dropped, failure: backup || dropped || failure,
          router,
          detail: dropped ? '出口链路不可达，该 IP 包没有继续转发。路由更新后，后续包可以使用备用路径。' : routeAction,
          state: dropped ? '出口链路故障' : `目标 203.0.113.42 · TTL ${64 - hop} → ${63 - hop}`,
          caption: caption ?? '每台路由器按目的地址查转发表，不负责把原文件重组。'
        });
      });
    };
    hopFrames('A', 1, []);
    frames.push({ buffer: [1], router: '接收端 · TCP', detail: '收到片段 ①，确认连续收到的字节。', caption: '缓冲区已有片段 ①。' });
    hopFrames('B', 2, [1], { failed: true, caption: '片段 ② 在路径 B 的最后一跳遇到链路故障。' });
    hopFrames('A', 3, [1], { failure: true, caption: '片段 ③ 仍可经其他路径抵达。' });
    frames.push({ buffer: [1, 3], failure: true, router: '接收端 · TCP', detail: '暂存片段 ③，确认号仍指向缺失字节。', caption: '接收端不会将错序到达的字节当成完整文件交付。' });
    hopFrames('C', 2, [1, 3], { backup: true, caption: '发送端重传片段 ②。此时转发表已有备用路径 C。' });
    frames.push({ buffer: [1, 2, 3], backup: true, failure: true, router: '接收端 · TCP', detail: '缺口已补齐，按序向应用交付 ①②③，并确认已收到的连续字节。', caption: '应用收到与发送文件一致的字节流。' });
    tcpFrames.splice(0, tcpFrames.length, ...frames);
  }

  makeTopology([3, 2, 4]);
  const tcpSequence = mountSequence(tcp, tcpFrames, (frame) => {
    const { buffer = [], backup, failure, route, hop, packet, dropped } = frame;
    const visibleRoutes = backup ? ['A', 'B', 'C'] : ['A', 'B'];
    routeMap.replaceChildren(...visibleRoutes.map(key => {
      const row = document.createElement('div');
      row.className = 'tcp-route';
      row.classList.toggle('unavailable', key === 'B' && failure);
      const label = document.createElement('span');
      label.textContent = `路径 ${key}`;
      const track = document.createElement('div');
      track.className = 'tcp-hops';
      const nodes = topology[key].map((name, index) => {
        const node = document.createElement('span');
        node.className = 'tcp-router';
        node.textContent = name;
        if (key === route && index === hop) {
          node.classList.add(dropped ? 'dropped' : 'at-router');
          node.setAttribute('aria-current', 'step');
          const marker = document.createElement('b');
          marker.className = 'tcp-packet';
          marker.textContent = packetSymbols[packet - 1];
          node.append(marker);
        }
        return node;
      });
      track.append(...nodes);
      row.append(label, track);
      return row;
    }));
    tcp.querySelector('[data-router]').textContent = frame.router;
    tcp.querySelector('[data-router-detail]').textContent = frame.detail;
    tcp.querySelector('[data-tcp-state]').textContent = frame.state ?? '';
    tcp.querySelectorAll('[data-slot]').forEach((slot, index) => {
      const received = buffer.includes(index + 1);
      slot.classList.toggle('received', received);
      slot.setAttribute('aria-label', `片段 ${index + 1}，${received ? '已接收' : '待接收'}`);
    });
  });

  const regenerate = document.createElement('button');
  regenerate.type = 'button';
  regenerate.className = 'button';
  regenerate.textContent = '生成新拓扑';
  regenerate.addEventListener('click', () => {
    const previous = [topology.A.length, topology.B.length].join();
    let lengths;
    do {
      lengths = Array.from({ length: 3 }, () => 2 + Math.floor(Math.random() * 3));
    } while (lengths.slice(0, 2).join() === previous);
    makeTopology(lengths);
    tcpSequence.reset();
  });
  tcp.querySelector('[data-controls]').append(regenerate);

  const shaText = document.querySelector('#sha-text');
  const shaResult = document.querySelector('#sha-result');
  const shaStatus = document.querySelector('#sha-status');
  let shaRun = 0;
  async function showDigest() {
    const run = ++shaRun;
    const bytes = encoder.encode(shaText.value);
    try {
      const digest = await sha256(bytes);
      if (run !== shaRun) return;
      shaResult.value = hex(digest);
      shaStatus.textContent = `UTF-8：${bytes.length} 字节。空格和换行也包含在内。`;
    } catch {
      if (run !== shaRun) return;
      shaResult.value = '';
      shaStatus.textContent = '此浏览器环境未开放 SHA-256 计算。请通过 HTTPS 或本地预览打开。';
    }
  }
  shaText.addEventListener('input', showDigest);
  showDigest();

  const flowImage = document.querySelector('#bitcoin-flow-img');
  const flowButton = document.querySelector('#bitcoin-flow-toggle');
  const flowPoster = flowImage.getAttribute('src');
  let playingFlow = false;
  function setFlowPlaying(playing) {
    playingFlow = playing;
    flowImage.src = playing ? 'course-assets/network-media/bitcoin-transaction-flow.gif' : flowPoster;
    flowButton.textContent = playing ? '停止 GIF' : '播放 GIF';
  }
  flowButton.addEventListener('click', () => setFlowPlaying(!playingFlow));
  stage.addEventListener('slidechange', () => {
    if (playingFlow && flowImage.closest('.slide').hidden) setFlowPlaying(false);
  });

  const rsaParameters = name => ({ name, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' });
  const plain = '文件编号：FB5807P-03';
  const payment = 'Alex → Ben: 0.40 BTC';
  const changedPayment = 'Alex → Ben: 0.90 BTC';

  const encryption = document.querySelector('[data-crypto="encryption"]');
  const encryptionLabels = ['接收方生成密钥', '用接收方公钥加密', '传输密文', '用接收方私钥解密'];
  const encryptionFrames = [
    '浏览器生成一对临时 RSA 密钥。接收方公开公钥并保留私钥。',
    '发送方用接收方公钥，通过带随机填充的 RSA-OAEP 加密短消息。演示参数为 RSA-2048 与 SHA-256。',
    '网络中传输的是密文字节，单独持有接收方公钥无法直接解密。',
    '接收方用配对私钥还原消息。大文件通常由对称加密保护，只用公钥机制建立或包裹会话密钥。'
  ].map(caption => ({ caption }));
  let encryptionExample;
  async function encryptExample() {
    const keys = await crypto.subtle.generateKey(rsaParameters('RSA-OAEP'), false, ['encrypt', 'decrypt']);
    const cipher = await crypto.subtle.encrypt('RSA-OAEP', keys.publicKey, encoder.encode(plain));
    return { keys, cipher };
  }
  mountSequence(encryption, encryptionFrames, async (_, index, isCurrent) => {
    renderPath(encryption, encryptionLabels, index);
    const cipherText = encryption.querySelector('[data-value="cipher"]');
    const decoded = encryption.querySelector('[data-value="plain"]');
    cipherText.textContent = index ? '正在运算…' : '尚未加密';
    decoded.textContent = '尚未解密';
    if (!index) {
      encryptionExample = undefined;
      return;
    }
    encryptionExample ??= encryptExample();
    const { keys, cipher } = await encryptionExample;
    if (!isCurrent()) return;
    cipherText.textContent = `${hex(cipher).slice(0, 48)}… · ${cipher.byteLength} 字节`;
    if (index === 3) {
      const result = await crypto.subtle.decrypt('RSA-OAEP', keys.privateKey, cipher);
      if (isCurrent()) decoded.textContent = new TextDecoder().decode(result);
    }
  });

  const signature = document.querySelector('[data-crypto="signature"]');
  const signatureLabels = ['消息与私钥', '生成签名', '用公钥验签', '修改内容再验签'];
  const signatureFrames = [
    `待签消息：${payment}。签名者持有私钥，验证者取得其公钥。`,
    '浏览器用 RSA-PSS（SHA-256，32 字节盐）对消息签名，产生独立的签名字节。',
    '接收方用同一公钥验证消息与签名的匹配关系。',
    `将消息改为 ${changedPayment}，保留原签名与原公钥；再次验证。`
  ].map(caption => ({ caption }));
  let signatureExample;
  const signParameters = { name: 'RSA-PSS', saltLength: 32 };
  async function signExample() {
    const keys = await crypto.subtle.generateKey(rsaParameters('RSA-PSS'), false, ['sign', 'verify']);
    const signed = await crypto.subtle.sign(signParameters, keys.privateKey, encoder.encode(payment));
    return { keys, signed };
  }
  mountSequence(signature, signatureFrames, async (_, index, isCurrent) => {
    renderPath(signature, signatureLabels, index);
    const value = signature.querySelector('[data-value="signature"]');
    const verdict = signature.querySelector('[data-value="verdict"]');
    value.textContent = index ? '正在运算…' : '尚未签名';
    verdict.textContent = '尚未验证';
    if (!index) {
      signatureExample = undefined;
      return;
    }
    signatureExample ??= signExample();
    const { keys, signed } = await signatureExample;
    if (!isCurrent()) return;
    value.textContent = `${hex(signed).slice(0, 48)}… · ${signed.byteLength} 字节`;
    if (index >= 2) {
      const message = index === 2 ? payment : changedPayment;
      const valid = await crypto.subtle.verify(signParameters, keys.publicKey, signed, encoder.encode(message));
      if (isCurrent()) verdict.textContent = valid ? '通过 · 消息匹配' : '失败 · 消息与签名不匹配';
    }
  });

  const utxo = document.querySelector('[data-utxo]');
  const utxoFrames = [
    { caption: 'Alex 持有一个 1 BTC 的未花费输出，记作 T0:0。', ledger: ['T0:0 · Alex · 1.00 BTC'], event: '尚未提交交易' },
    { caption: 'Alex 构造并签署 T1，引用 T0:0。节点检查授权、金额和输入是否仍未花费。', ledger: ['T0:0 · Alex · 1.00 BTC'], event: 'T1 通过验证，等待纳入区块' },
    { caption: 'T1 纳入有效链。T0:0 从 UTXO 集删除。支付和找零是两个独立的新输出。', ledger: ['T1:0 · Ben · 0.40 BTC', 'T1:1 · Alex · 0.59 BTC'], event: 'T1 入块 · 手续费 0.01 BTC' },
    { caption: 'T2 试图再次花 T0:0。即使签名正确，当前链上的输入已花费，节点拒绝 T2。', ledger: ['T1:0 · Ben · 0.40 BTC', 'T1:1 · Alex · 0.59 BTC'], event: 'T2 拒绝 · 引用已花费的输出' }
  ];
  mountSequence(utxo, utxoFrames, ({ ledger, event }, index) => {
    renderPath(utxo, ['初始状态', '签署并广播', '区块确认', '拒绝重复花费'], index);
    utxo.querySelector('[data-ledger]').replaceChildren(...ledger.map(entry => {
      const item = document.createElement('li');
      item.textContent = entry;
      return item;
    }));
    utxo.querySelector('[data-event]').textContent = event;
  });

  const chain = document.querySelector('[data-chain]');
  const chainFrames = [
    { amount: '0.40', caption: '区块 B 保存了区块 A 的原始摘要。按原内容重算，两个值应相同。' },
    { amount: '0.90', caption: '把 A 中的金额改为 0.90 BTC。A 的新摘要和 B 保存的旧值不匹配，链接检查失败。' },
    { amount: '0.40', caption: '恢复原内容后再次匹配。示例对文本求摘要，真实 Bitcoin 链接的是前一区块头的双 SHA-256。' }
  ];
  let originalHash;
  mountSequence(chain, chainFrames, async ({ amount }, index, isCurrent) => {
    const content = `Ben 收到 ${amount} BTC`;
    chain.querySelector('[data-chain-content]').textContent = content;
    chain.querySelector('[data-chain-status]').textContent = '正在校验';
    originalHash ??= sha256('Ben 收到 0.40 BTC');
    const [actual, saved] = await Promise.all([sha256(content), originalHash]);
    if (!isCurrent()) return;
    chain.querySelector('[data-chain-a]').textContent = hex(actual).slice(0, 20) + '…';
    chain.querySelector('[data-chain-b]').textContent = hex(saved).slice(0, 20) + '…';
    chain.querySelector('[data-chain-status]').textContent = hex(actual) === hex(saved) ? '匹配' : '摘要不同 · 链接断开';
    chain.classList.toggle('mismatch', index === 1);
  });

  const fork = document.querySelector('[data-fork]');
  const forkFrames = [
    { blocks: 0, caption: '多个节点从同一个已知区块继续验证。' },
    { blocks: 1, caption: 'A1 和 B1 大致同时被发现。在同等难度、同等累计工作量下，节点可能暂时选择不同链头。' },
    { blocks: 2, caption: 'A2 接到 A1 后，A 分支累计工作量领先。节点核验 A2 与其祖先链的有效性。' },
    { blocks: 2, accepted: true, caption: '先选择 B 的节点切换到 A，发生短暂重组。B1 中尚未在 A 确认的交易可重新等待打包，前提是仍有效。' }
  ];
  mountSequence(fork, forkFrames, ({ blocks, accepted }) => {
    const [a1, a2, b1] = fork.querySelectorAll('[data-next-block]');
    a1.classList.toggle('present', blocks >= 1);
    a2.classList.toggle('present', blocks >= 2);
    b1.classList.toggle('present', blocks >= 1);
    fork.querySelector('[data-branch="a"]').classList.toggle('accepted', Boolean(accepted));
    fork.querySelector('[data-branch="b"]').classList.toggle('discarded', Boolean(accepted));
  });

  const pow = document.querySelector('[data-pow]');
  const mine = pow.querySelector('[data-mine]');
  const nonceValue = pow.querySelector('[data-nonce]');
  const hashValue = pow.querySelector('[data-work-hash]');
  const miningCaption = pow.querySelector('[data-caption]');
  let miningRun = 0;

  function resetMining() {
    miningRun += 1;
    mine.disabled = false;
    nonceValue.textContent = '—';
    hashValue.textContent = '—';
    miningCaption.textContent = '教学目标：哈希以两个十六进制 0 开头，约每 256 次尝试命中一次。';
  }

  mine.addEventListener('click', async () => {
    const run = ++miningRun;
    mine.disabled = true;
    miningCaption.textContent = '正在对教学区块头尝试不同 nonce。';
    try {
      for (let base = 0; base < 4096 && run === miningRun; base += 8) {
        const batch = await Promise.all(Array.from({ length: 8 }, async (_, i) => ({
          nonce: base + i,
          hash: hex(await sha256(await sha256(`FB5807P|prev=a9c2|merkle=ff72|nonce=${base + i}`)))
        })));
        if (run !== miningRun) return;
        const success = batch.find(item => item.hash.startsWith('00'));
        const latest = success ?? batch.at(-1);
        nonceValue.textContent = String(latest.nonce);
        hashValue.textContent = latest.hash;
        if (success) {
          miningCaption.textContent = `找到满足目标的 nonce：${latest.nonce}。验证者只需按相同规则重算一次。`;
          return;
        }
        await new Promise(resolve => setTimeout(resolve, 36));
      }
      if (run === miningRun) miningCaption.textContent = '本轮未发现满足目标的摘要。';
    } catch {
      if (run === miningRun) miningCaption.textContent = '此浏览器未能执行 SHA-256。';
    } finally {
      if (run === miningRun) mine.disabled = false;
    }
  });
  pow.querySelector('[data-reset-mining]').addEventListener('click', resetMining);
  stage.addEventListener('slidechange', () => {
    if (pow.closest('.slide').hidden && mine.disabled) resetMining();
  });

  const video = document.querySelector('#history-video');
  const playFilm = video.querySelector('[data-video]');
  playFilm.addEventListener('click', () => {
    const iframe = document.createElement('iframe');
    iframe.title = 'History of the Internet · Melih Bilgil';
    iframe.src = 'https://player.vimeo.com/video/2696386?autoplay=1&dnt=1';
    iframe.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
    iframe.allowFullscreen = true;
    iframe.referrerPolicy = 'strict-origin-when-cross-origin';
    video.replaceChildren(iframe);
    iframe.focus();
  });
  stage.addEventListener('slidechange', () => {
    if (video.closest('.slide').hidden && video.firstElementChild !== playFilm) video.replaceChildren(playFilm);
  });
})();
