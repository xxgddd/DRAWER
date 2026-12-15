(function createAtlasView(root) {
  const MODE_STORAGE_KEY = 'drawer_universe_mode_v1';
  const NARRATIVE_STORAGE_KEY = 'drawer_atlas_narratives_v1';
  const GUIDE_STORAGE_KEY = 'drawer_atlas_guide_dismissed_v1';
  const GUIDE_DURATIONS = { 1: 3200, 2: 4600, 3: 5600 };
  const ANCHOR_VERSION = 1;
  const CLUSTER_COLORS = ['#ff9440', '#57c4c9', '#ffb870', '#8fdce0', '#d6a85a', '#75b9e6'];
  const AXIS_TERMS = {
    inward: ['自我 inner self', '情绪 emotion', '身体 body', '记忆 memory', '感受 feeling'],
    outward: ['他人 other people', '关系 relationship', '城市 city', '社会 society', '世界 world'],
    absorb: ['观察 observe', '理解 understand', '感知 perceive', '记住 remember', '反思 reflect'],
    output: ['做 make', '造 create', '改变 change', '行动 act', '建立 build']
  };
  const initialQueryMode = new URLSearchParams(window.location.search).get('view');
  const queryMode = initialQueryMode === 'atlas'
    ? 'atlas'
    : initialQueryMode === 'world'
      ? 'world'
      : initialQueryMode === 'universe'
        ? 'gravity'
        : null;
  const storedMode = localStorage.getItem(MODE_STORAGE_KEY);
  let atlasMode = queryMode || (['gravity', 'atlas', 'world'].includes(storedMode) ? storedMode : 'gravity');
  let atlasJob = null;
  let atlasData = null;
  let selectedTerraId = null;
  let atlasResizeObserver = null;
  let semanticContext = null;
  let semanticContextJob = null;
  let atlasGuideActive = false;
  let atlasGuidePhase = 0;
  let atlasGuideTimer = null;
  let atlasDemoActive = new URLSearchParams(window.location.search).get('atlasDemo') === '1'
    || new URLSearchParams(window.location.search).get('demo') === 'year';

  function isActive() {
    return atlasMode === 'atlas'
      && document.getElementById('universeView')?.style.display !== 'none';
  }

  function updateModeChrome() {
    const view = document.getElementById('universeView');
    view?.classList.toggle('atlas-mode', atlasMode === 'atlas');
    view?.classList.toggle('world-mode', atlasMode === 'world');
    const gravityButton = document.getElementById('universeGravityModeBtn');
    const atlasButton = document.getElementById('universeAtlasModeBtn');
    const worldButton = document.getElementById('universeWorldModeBtn');
    gravityButton?.classList.toggle('active', atlasMode === 'gravity');
    atlasButton?.classList.toggle('active', atlasMode === 'atlas');
    worldButton?.classList.toggle('active', atlasMode === 'world');
    gravityButton?.setAttribute('aria-pressed', String(atlasMode === 'gravity'));
    atlasButton?.setAttribute('aria-pressed', String(atlasMode === 'atlas'));
    worldButton?.setAttribute('aria-pressed', String(atlasMode === 'world'));
    document.getElementById('atlasView')?.setAttribute('aria-hidden', String(atlasMode !== 'atlas'));
    document.getElementById('worldWindowView')?.setAttribute('aria-hidden', String(atlasMode !== 'world'));
  }

  function switchMode(mode) {
    if (atlasMode === 'atlas' && mode !== 'atlas' && atlasGuideTimer) {
      clearTimeout(atlasGuideTimer);
      atlasGuideTimer = null;
    }
    atlasMode = ['atlas', 'world'].includes(mode) ? mode : 'gravity';
    localStorage.setItem(MODE_STORAGE_KEY, atlasMode);
    updateModeChrome();
    hideAtlasTooltip();
    if (atlasMode !== 'gravity') {
      closeUniverseInspector();
      closeUChat();
      hideUniverseNodePreview();
      if (universeSim) {
        universeSim.stop();
        universeSim = null;
      }
    }
    if (atlasMode === 'atlas') {
      window.DrawerWorldWindow?.deactivate();
      if (shouldOfferGuide() && !atlasGuideActive) startGuide();
      else if (atlasGuideActive) scheduleGuideAdvance();
      renderAtlas();
    } else if (atlasMode === 'world') {
      closeExpedition();
      window.DrawerWorldWindow?.activate();
    } else {
      closeExpedition();
      window.DrawerWorldWindow?.deactivate();
      renderUniverse();
    }
  }

  function activate() {
    updateModeChrome();
    if (atlasMode === 'atlas') {
      if (shouldOfferGuide() && !atlasGuideActive) startGuide();
      renderAtlas();
    }
    else if (atlasMode === 'world') window.DrawerWorldWindow?.activate();
    else renderUniverse();
  }

  function getAnchorDescriptors() {
    return Object.entries(AXIS_TERMS).flatMap(([pole, terms]) => terms.map((term, index) => {
      const text = `语义坐标锚点 / semantic axis anchor: ${term}`;
      return {
        id: `__atlas_anchor_v${ANCHOR_VERSION}_${pole}_${index}`,
        pole,
        text,
        fingerprint: DrawerSemanticSpace.fingerprint(text)
      };
    }));
  }

  async function getAtlasAnchorMeans() {
    await hydrateEmbeddingCache();
    const descriptors = getAnchorDescriptors();
    const stale = descriptors.filter(descriptor => {
      const record = ideaEmbeddingCache.get(String(descriptor.id));
      return !record
        || record.cacheVersion !== EMBEDDING_CACHE_VERSION
        || record.model !== EMBEDDING_MODEL
        || record.fingerprint !== descriptor.fingerprint;
    });
    if (stale.length) {
      const records = await requestIdeaEmbeddings(stale, 'atlas-anchors');
      records.forEach(record => ideaEmbeddingCache.set(String(record.id), record));
      await persistEmbeddingRecords(records);
    }
    const vectorsByPole = {};
    descriptors.forEach(descriptor => {
      const record = ideaEmbeddingCache.get(String(descriptor.id));
      if (!record?.vector) return;
      (vectorsByPole[descriptor.pole] ||= []).push(record.vector);
    });
    const means = Object.fromEntries(
      Object.entries(vectorsByPole).map(([pole, vectors]) => [pole, DrawerAtlasSpace.meanVector(vectors)])
    );
    if (!means.inward?.length || !means.outward?.length || !means.absorb?.length || !means.output?.length) {
      throw new Error('Atlas axis anchors are incomplete');
    }
    return means;
  }

  function buildLocalSemanticContext(signature) {
    const themes = [
      { words: ['记忆','关系','承诺','陌生人','旧物','未来的自己'], x: -0.55, y: -0.28 },
      { words: ['创作','表达','写作','灵感','原型','声音','展览'], x: -0.34, y: 0.58 },
      { words: ['城市','社区','居民','公共','剧场','共同','共享'], x: 0.62, y: 0.42 },
      { words: ['身体','情绪','疲惫','焦虑','睡眠','饮食','能量'], x: -0.62, y: -0.64 },
      { words: ['未来','技术','人工智能','算法','机器','产品','职业'], x: 0.58, y: 0.65 },
      { words: ['自然','季节','雨水','树木','候鸟','月相','气候'], x: 0.46, y: -0.58 }
    ];
    const axisWords = {
      inward: ['自我','情绪','身体','记忆','感受','睡眠','焦虑','内心'],
      outward: ['城市','社区','社会','世界','公共','他人','居民','自然'],
      absorb: ['观察','理解','感知','记忆','记录','倾听','回看','学习'],
      output: ['创造','行动','制作','原型','设计','建立','写作','工具','实验','改变']
    };
    const score = (text, words) => words.reduce((sum, word) => sum + (text.includes(word) ? 1 : 0), 0);
    const points = ideas.map((idea, index) => {
      const descriptor = getIdeaSemanticDescriptor(idea);
      const text = `${idea.name || ''} ${descriptor.text || ''}`;
      const theme = themes
        .map(candidate => ({ ...candidate, score: score(text, candidate.words) }))
        .sort((left, right) => right.score - left.score)[0];
      const hashText = DrawerSemanticSpace.fingerprint(`${idea.id}:${idea.name}`);
      const hash = parseInt(hashText.slice(0, 8), 16) || index * 7919;
      const jitterX = ((hash % 101) / 100 - 0.5) * 0.22;
      const jitterY = (((hash >> 7) % 101) / 100 - 0.5) * 0.22;
      const inward = score(text, axisWords.inward);
      const outward = score(text, axisWords.outward);
      const absorb = score(text, axisWords.absorb);
      const output = score(text, axisWords.output);
      const axisX = (outward - inward) / Math.max(1, outward + inward);
      const axisY = (output - absorb) / Math.max(1, output + absorb);
      const hasTheme = theme?.score > 0;
      const rawX = (hasTheme ? theme.x * 0.76 : axisX * 0.72) + axisX * 0.24 + jitterX;
      const rawY = (hasTheme ? theme.y * 0.76 : axisY * 0.72) + axisY * 0.24 + jitterY;
      return {
        id: idea.id,
        idea,
        x: Math.max(-0.95, Math.min(0.95, rawX)),
        y: Math.max(-0.95, Math.min(0.95, rawY)),
        rawX,
        rawY,
        localFallback: true
      };
    });
    const rawXs = points.map(point => point.rawX);
    const rawYs = points.map(point => point.rawY);
    return {
      signature,
      points,
      items: [],
      anchorMeans: null,
      rawBounds: {
        xMin: Math.min(...rawXs),
        xMax: Math.max(...rawXs),
        yMin: Math.min(...rawYs),
        yMax: Math.max(...rawYs)
      },
      vectorDimension: 0,
      localFallback: true
    };
  }

  async function getSemanticContext(force = false) {
    const signature = DrawerSemanticSpace.fingerprint(JSON.stringify(
      ideas.map(idea => {
        const descriptor = getIdeaSemanticDescriptor(idea);
        return [String(idea.id), descriptor.fingerprint];
      })
    ));
    if (!force && semanticContext?.signature === signature) return semanticContext;
    if (!force && semanticContextJob) return semanticContextJob;
    if (!ideas.length) {
      semanticContext = { signature, points: [], items: [], anchorMeans: null, rawBounds: null, vectorDimension: 0 };
      return semanticContext;
    }

    semanticContextJob = (async () => {
      try {
        await refreshIdeaEmbeddings(ideas);
        const anchorMeans = await getAtlasAnchorMeans();
        const items = ideas.map(idea => {
          const record = getCurrentIdeaEmbedding(idea);
          return record ? { id: idea.id, idea, vector: record.vector } : null;
        }).filter(Boolean);
        if (!items.length) throw new Error('No idea embeddings are available');
        const points = DrawerAtlasSpace.projectItems(items, anchorMeans, DrawerSemanticSpace.cosineSimilarity);
        const rawXs = points.map(point => point.rawX);
        const rawYs = points.map(point => point.rawY);
        const context = {
          signature,
          points,
          items,
          anchorMeans,
          rawBounds: {
            xMin: Math.min(...rawXs),
            xMax: Math.max(...rawXs),
            yMin: Math.min(...rawYs),
            yMax: Math.max(...rawYs)
          },
          vectorDimension: items[0]?.vector?.length || 0
        };
        semanticContext = context;
        return context;
      } catch (error) {
        console.warn('Atlas is using local semantic coordinates:', error.message);
        semanticContext = buildLocalSemanticContext(signature);
        return semanticContext;
      }
    })().finally(() => {
      semanticContextJob = null;
    });
    return semanticContextJob;
  }

  function setAtlasLoading(message, visible = true) {
    const loading = document.getElementById('atlasLoading');
    const text = document.getElementById('atlasLoadingText');
    if (text) text.textContent = message;
    loading?.classList.toggle('hidden', !visible);
  }

  function shouldOfferGuide() {
    if (atlasDemoActive) return false;
    const forced = new URLSearchParams(window.location.search).get('concept') === '1';
    if (forced) return true;
    if (localStorage.getItem(GUIDE_STORAGE_KEY)) return false;
    return ideas.filter(idea => idea.card?.core).length < 4;
  }

  function buildConceptAtlasData(phase = atlasGuidePhase || 1) {
    const sourceIdeas = typeof buildConceptUniverseIdeas === 'function'
      ? buildConceptUniverseIdeas(false)
      : [];
    const coordinates = [
      [-0.62, -0.2],
      [0.3, 0.28],
      [0.58, -0.05],
      [-0.34, 0.18]
    ];
    const points = sourceIdeas.slice(0, 4).map((idea, index) => ({
      id: idea.id,
      idea,
      x: coordinates[index][0],
      y: coordinates[index][1],
      rawX: coordinates[index][0],
      rawY: coordinates[index][1]
    }));
    const makeCluster = (id, indexes, name, color) => {
      const clusterPoints = indexes.map(index => points[index]).filter(Boolean);
      const centroid = {
        x: clusterPoints.reduce((sum, point) => sum + point.x, 0) / Math.max(1, clusterPoints.length),
        y: clusterPoints.reduce((sum, point) => sum + point.y, 0) / Math.max(1, clusterPoints.length)
      };
      const layoutPoints = clusterPoints.map(point => ({ ...point, layoutX: point.x, layoutY: point.y, clusterId: id }));
      return {
        id,
        points: clusterPoints,
        centroid,
        name,
        color,
        isConstellation: phase >= 2 && clusterPoints.length >= 2,
        layoutPoints,
        edges: phase >= 2 ? DrawerAtlasSpace.minimumSpanningTree(layoutPoints) : [],
        firstTimestamp: Math.min(...clusterPoints.map(point => Number(point.idea.createdAt || Date.now())))
      };
    };
    const clusters = phase >= 2
      ? [
          makeCluster('concept-emotion', [1, 2], t('情绪与日常', 'Mood & Everyday'), CLUSTER_COLORS[0]),
          makeCluster('concept-belonging', [0, 3], t('需要感与容器', 'Belonging & Containers'), CLUSTER_COLORS[1])
        ]
      : points.map((_, index) => makeCluster(`concept-single-${index}`, [index], '', '#d8dbdc'));
    const terraRegions = phase >= 3 ? [{
      id: 'concept-terra-action',
      x: 0.02,
      y: 0.78,
      radius: 0.22,
      area: 0.16,
      searchArea: 'output',
      name: t('行动与实验', 'Action & Experiments'),
      starter: t('如果把其中一个想法做成明天能试一次的东西，它会是什么？', 'What could one of these ideas become if you tried it once tomorrow?'),
      alternatives: [
        t('哪颗星最接近一个可以动手的原型？', 'Which star is closest to a prototype you can make?'),
        t('什么小实验能让这片空白出现第一颗星？', 'What small experiment could place the first star here?')
      ]
    }] : [];
    return { points, clusters, terraRegions, vectorDimension: 0, conceptPreview: true, conceptPhase: phase };
  }

  function updateGuide() {
    const guide = document.getElementById('atlasConceptGuide');
    if (!guide) return;
    const title = document.getElementById('atlasConceptGuideTitle');
    const body = document.getElementById('atlasConceptGuideBody');
    const steps = [...guide.querySelectorAll('.concept-guide-step')];
    guide.classList.add('show');
    guide.classList.remove('phase-1', 'phase-2', 'phase-3', 'action-ready');
    guide.classList.add(`phase-${atlasGuidePhase}`);
    guide.setAttribute('aria-hidden', 'false');
    steps.forEach((step, index) => {
      step.classList.toggle('active', index < atlasGuidePhase);
      step.classList.toggle('current', index === atlasGuidePhase - 1);
      if (index === atlasGuidePhase - 1) step.setAttribute('aria-current', 'step');
      else step.removeAttribute('aria-current');
    });
    if (atlasGuidePhase === 1) {
      title.textContent = t('同一批星，落在坐标里', 'The same stars settle into coordinates');
      body.textContent = t('这里不评判点子的好坏，只看它们更靠近内心还是世界、吸收还是产出。', 'This map does not judge ideas. It places them between self and world, absorbing and making.');
    } else if (atlasGuidePhase === 2) {
      title.textContent = t('靠近的星，慢慢连成星座', 'Nearby stars slowly form constellations');
      body.textContent = t('反复靠近的注意力会被辨认成星座，让你看见这一年真正围绕过什么。', 'Recurring directions become constellations, revealing what your attention has really orbited.');
    } else {
      title.textContent = t('空白也是你的轮廓', 'Blank space is part of your shape');
      body.textContent = t('没有星星的区域会成为未知地带。它不是缺失，而是一张可以出发的邀请。', 'A region without stars becomes uncharted territory—not a failure, but an invitation to depart.');
    }
  }

  function scheduleGuideAdvance() {
    if (atlasGuideTimer) clearTimeout(atlasGuideTimer);
    atlasGuideTimer = null;
    if (!atlasGuideActive || !isActive()) return;
    if (atlasGuidePhase >= 3) {
      atlasGuideTimer = setTimeout(() => {
        if (atlasGuideActive && isActive()) {
          document.getElementById('atlasConceptGuide')?.classList.add('action-ready');
        }
      }, 2200);
      return;
    }
    atlasGuideTimer = setTimeout(() => goToGuidePhase(atlasGuidePhase + 1), GUIDE_DURATIONS[atlasGuidePhase]);
  }

  function goToGuidePhase(phase) {
    atlasGuideActive = true;
    atlasGuidePhase = Math.max(1, Math.min(3, Number(phase) || 1));
    selectedTerraId = atlasGuidePhase >= 3 ? 'concept-terra-action' : null;
    atlasData = buildConceptAtlasData(atlasGuidePhase);
    updateGuide();
    setAtlasLoading('', false);
    updateAtlasMeta(atlasData);
    if (isActive()) {
      renderAtlasSvg(atlasData);
      renderExpedition(atlasData.terraRegions.find(region => region.id === selectedTerraId));
    }
    scheduleGuideAdvance();
  }

  function startGuide() {
    goToGuidePhase(1);
  }

  function finishGuide() {
    localStorage.setItem(GUIDE_STORAGE_KEY, '1');
    if (atlasGuideTimer) clearTimeout(atlasGuideTimer);
    atlasGuideTimer = null;
    atlasGuideActive = false;
    atlasGuidePhase = 0;
    selectedTerraId = null;
    atlasData = null;
    const guide = document.getElementById('atlasConceptGuide');
    guide?.classList.remove('show');
    guide?.setAttribute('aria-hidden', 'true');
    closeExpedition();
    renderAtlas(true);
  }

  function ideaDepth(idea) {
    const userTurns = getIdeaUserTurnCount(idea);
    const nodeCount = (idea.nodes || []).length;
    const branchCount = (idea.card?.branches || []).length;
    return 1 + userTurns * 1.25 + nodeCount * 0.9 + branchCount * 0.75 + (idea.card?.core ? 2 : 0);
  }

  function ideaDepthRatio(idea) {
    return Math.max(0, Math.min(1, (ideaDepth(idea) - 2.5) / 15));
  }

  function ideaSynthesisRatio(idea) {
    const nodeCount = (idea.nodes || []).length;
    const branchCount = (idea.card?.branches || []).length;
    const connectedNodes = Math.max(0, Math.min(1, (nodeCount - 2) / 5));
    const branching = Math.max(0, Math.min(1, (branchCount - 1) / 4));
    return connectedNodes * 0.58 + branching * 0.42;
  }

  function stableUnit(value) {
    const hash = DrawerSemanticSpace.fingerprint(String(value));
    return (parseInt(hash, 36) % 10000) / 9999;
  }

  function ideaRecency(idea) {
    const timestamp = Number(idea.updatedAt || idea.createdAt || Date.now());
    const days = Math.max(0, Date.now() - timestamp) / (24 * 60 * 60 * 1000);
    return 0.4 + Math.exp(-days / 150) * 0.6;
  }

  function clusterFallbackName(cluster) {
    const { x, y } = cluster.centroid;
    if (Math.abs(x) < 0.22 && Math.abs(y) < 0.22) return 'Threshold & Change';
    if (x < 0 && y < 0) return 'Inner Reflection';
    if (x < 0 && y >= 0) return 'Personal Making';
    if (x >= 0 && y < 0) return 'World Watching';
    return 'Public Building';
  }

  function semanticClusterColor(cluster) {
    const x = Math.max(-1, Math.min(1, Number(cluster.centroid?.x) || 0));
    const neutral = '#d7d4cb';
    return x < 0
      ? d3.interpolateRgb(neutral, '#57c4c9')(-x)
      : d3.interpolateRgb(neutral, '#ff9440')(x);
  }

  function buildClusterBridges(clusters) {
    const constellations = clusters.filter(cluster => cluster.isConstellation);
    const candidates = [];
    for (let leftIndex = 0; leftIndex < constellations.length; leftIndex++) {
      for (let rightIndex = leftIndex + 1; rightIndex < constellations.length; rightIndex++) {
        const left = constellations[leftIndex];
        const right = constellations[rightIndex];
        let nearest = null;
        left.layoutPoints.forEach(source => right.layoutPoints.forEach(target => {
          const distance = Math.hypot(source.layoutX - target.layoutX, source.layoutY - target.layoutY);
          if (!nearest || distance < nearest.distance) nearest = { source, target, distance };
        }));
        if (nearest) candidates.push({ ...nearest, left, right });
      }
    }
    candidates.sort((a, b) => a.distance - b.distance);
    const parent = new Map(constellations.map(cluster => [cluster.id, cluster.id]));
    const find = id => {
      let root = id;
      while (parent.get(root) !== root) root = parent.get(root);
      return root;
    };
    const bridges = [];
    candidates.forEach(candidate => {
      const leftRoot = find(candidate.left.id);
      const rightRoot = find(candidate.right.id);
      if (leftRoot === rightRoot) return;
      parent.set(leftRoot, rightRoot);
      bridges.push(candidate);
    });
    return bridges.slice(0, 3);
  }

  function monthLabel(timestamp) {
    const date = new Date(Number(timestamp) || Date.now());
    return date.toLocaleString('en-US', { month: 'short' }).toUpperCase();
  }

  function loadNarrativeCache() {
    try {
      const parsed = JSON.parse(localStorage.getItem(NARRATIVE_STORAGE_KEY) || '{}');
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }

  function storeNarrativeCache(signature, narrative) {
    const cache = loadNarrativeCache();
    cache[signature] = { savedAt: Date.now(), narrative };
    const trimmed = Object.fromEntries(
      Object.entries(cache)
        .sort((left, right) => (right[1]?.savedAt || 0) - (left[1]?.savedAt || 0))
        .slice(0, 20)
    );
    localStorage.setItem(NARRATIVE_STORAGE_KEY, JSON.stringify(trimmed));
  }

  function atlasNarrativeSignature(clusters, terraRegions) {
    const payload = {
      language: currentLanguage,
      clusters: clusters.map(cluster => ({
        id: cluster.id,
        members: cluster.points.map(point => `${point.id}:${getIdeaSemanticDescriptor(point.idea).fingerprint}`).sort()
      })),
      terra: terraRegions.map(region => [region.column, region.row])
    };
    return DrawerSemanticSpace.fingerprint(JSON.stringify(payload));
  }

  function fallbackNarrative(clusters, terraRegions) {
    return {
      clusters: clusters.map(cluster => ({ id: cluster.id, name: clusterFallbackName(cluster) })),
      terra: terraRegions.map(region => ({ id: region.id, ...DrawerAtlasSpace.getTerraProfile(region.x, region.y) }))
    };
  }

  async function enrichAtlasNarrative(clusters, terraRegions) {
    const signature = atlasNarrativeSignature(clusters, terraRegions);
    const cached = loadNarrativeCache()[signature]?.narrative;
    if (cached) return cached;
    const fallback = fallbackNarrative(clusters, terraRegions);
    if (!clusters.length) return fallback;

    const clusterInput = clusters.map(cluster => ({
      id: cluster.id,
      centroid: {
        inwardOutward: Number(cluster.centroid.x.toFixed(2)),
        absorbOutput: Number(cluster.centroid.y.toFixed(2))
      },
      ideas: cluster.points.slice(0, 10).map(point => ({
        name: point.idea.name,
        core: point.idea.card?.core || '',
        tension: point.idea.card?.tensions || ''
      }))
    }));
    const terraInput = terraRegions.map(region => ({
      id: region.id,
      inwardOutward: Number(region.x.toFixed(2)),
      absorbOutput: Number(region.y.toFixed(2)),
      fallbackDomain: DrawerAtlasSpace.getTerraProfile(region.x, region.y).name
    }));

    try {
      const headers = { 'Content-Type': 'application/json', 'X-Drawer-Purpose': 'atlas-narrative' };
      if (apiKey) {
        headers[apiKey.startsWith('sk-') ? 'Authorization' : 'X-Access-Code'] = apiKey.startsWith('sk-')
          ? `Bearer ${apiKey}`
          : apiKey;
      }
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: 'Qwen/Qwen2.5-72B-Instruct',
          max_tokens: 1000,
          messages: [
            {
              role: 'system',
              content: `你在为一张二维语义星图命名。坐标轴固定为：
X -1=向内（自我、情绪、身体、记忆、感受），+1=向外（他人、关系、城市、社会、世界）。
Y -1=吸收（观察、理解、感知、记住、反思），+1=产出（做、造、改变、行动、建立）。

为每个 cluster 写一个英文短名，格式尽量为“A & B”，最多 3 个英文词。名字必须概括该簇的真实点子，不要复述坐标轴。
为每个 terra incognita 写：
- 英文领域名，格式“A & B”
- 一个有画面、可回答的探索问题
- 两个不同角度的备选问题
问题使用用户当前界面语言。不要把空区写成用户的缺陷，而要像一张温和的探索邀请。

严格返回 JSON：
{"clusters":[{"id":"cluster-0","name":"City & Belonging"}],"terra":[{"id":"terra-x","name":"Body & Health","starter":"问题","alternatives":["问题1","问题2"]}]}`
            },
            { role: 'user', content: JSON.stringify({ clusters: clusterInput, terra: terraInput }) }
          ]
        })
      });
      const payload = await response.json();
      if (!response.ok || !payload.choices?.[0]?.message?.content) throw new Error(payload.error || 'Atlas narrative failed');
      let raw = payload.choices[0].message.content;
      const firstBrace = raw.indexOf('{');
      const lastBrace = raw.lastIndexOf('}');
      if (firstBrace !== -1 && lastBrace !== -1) raw = raw.slice(firstBrace, lastBrace + 1);
      const parsed = JSON.parse(raw);
      const clusterById = new Map((parsed.clusters || []).map(item => [String(item.id), item]));
      const terraById = new Map((parsed.terra || []).map(item => [String(item.id), item]));
      const narrative = {
        clusters: fallback.clusters.map(item => {
          const generated = clusterById.get(item.id);
          return { ...item, name: String(generated?.name || item.name).trim() };
        }),
        terra: fallback.terra.map(item => {
          const generated = terraById.get(item.id);
          const alternatives = Array.isArray(generated?.alternatives)
            ? generated.alternatives.filter(Boolean).slice(0, 2)
            : item.alternatives;
          return {
            ...item,
            name: String(generated?.name || item.name).trim(),
            starter: String(generated?.starter || item.starter).trim(),
            alternatives: alternatives.length === 2 ? alternatives : item.alternatives
          };
        })
      };
      storeNarrativeCache(signature, narrative);
      return narrative;
    } catch (error) {
      console.warn('Atlas is using local labels:', error.message);
      return fallback;
    }
  }

  async function buildAtlasData() {
    if (!ideas.length) return { points: [], clusters: [], terraRegions: [] };
    setAtlasLoading(t('正在为所有点子生成语义坐标…', 'Mapping semantic coordinates for every idea…'));
    const context = await getSemanticContext();
    const { items, points: projected } = context;
    const clusters = DrawerAtlasSpace.clusterPoints(projected, { maxClusters: 6 }).map(cluster => {
      const spread = projected.length > 32 ? 0.2 : projected.length > 18 ? 0.18 : projected.length < 10 ? 0.14 : 0.16;
      const layoutPoints = DrawerAtlasSpace.layoutClusterPoints(cluster, spread);
      const isConstellation = cluster.points.length >= 2;
      return {
        ...cluster,
        isConstellation,
        color: isConstellation ? semanticClusterColor(cluster) : '#d8dbdc',
        layoutPoints,
        edges: DrawerAtlasSpace.minimumSpanningTree(layoutPoints),
        firstTimestamp: Math.min(...cluster.points.map(point => Number(point.idea.createdAt || point.idea.updatedAt || Date.now())))
      };
    });
    const terraRegions = DrawerAtlasSpace.findTerraIncognita(projected, {
      gridSize: 28,
      pointPadding: 0.2
    });
    setAtlasLoading(t('正在为星座和未知区域命名…', 'Naming constellations and uncharted regions…'));
    const narrative = await enrichAtlasNarrative(clusters, terraRegions);
    const clusterNarrative = new Map(narrative.clusters.map(item => [item.id, item]));
    const terraNarrative = new Map(narrative.terra.map(item => [item.id, item]));
    clusters.forEach(cluster => {
      cluster.name = clusterNarrative.get(cluster.id)?.name || clusterFallbackName(cluster);
    });
    terraRegions.forEach(region => {
      Object.assign(region, terraNarrative.get(region.id) || DrawerAtlasSpace.getTerraProfile(region.x, region.y));
    });
    const data = {
      points: projected,
      clusters,
      bridges: buildClusterBridges(clusters),
      terraRegions,
      vectorDimension: context.vectorDimension
    };
    reportLocalAtlasDiagnostics(data);
    return data;
  }

  function reportLocalAtlasDiagnostics(data) {
    if (!['127.0.0.1', 'localhost'].includes(window.location.hostname) || !data.points.length) return;
    const xs = data.points.map(point => point.x);
    const ys = data.points.map(point => point.y);
    fetch('/__dev/atlas-report', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pointCount: data.points.length,
        vectorDimension: data.vectorDimension,
        extent: {
          xMin: Math.min(...xs),
          xMax: Math.max(...xs),
          yMin: Math.min(...ys),
          yMax: Math.max(...ys)
        },
        clusters: data.clusters.map(cluster => ({
          id: cluster.id,
          name: cluster.name,
          stars: cluster.points.length,
          x: cluster.centroid.x,
          y: cluster.centroid.y
        })),
        terra: data.terraRegions.map(region => ({
          id: region.id,
          name: region.name,
          x: region.x,
          y: region.y,
          radius: region.radius,
          area: region.area,
          searchArea: region.searchArea
        }))
      })
    }).catch(() => {});
  }

  function mapFactory(domainStart, domainEnd, rangeStart, rangeEnd) {
    const span = domainEnd - domainStart || 1;
    return value => rangeStart + ((value - domainStart) / span) * (rangeEnd - rangeStart);
  }

  function buildSimulatedYearAtlasData() {
    const year = new Date().getFullYear();
    const ts = (month, day) => new Date(year, month - 1, day, 21, 15).getTime();
    const isEn = currentLanguage === 'en';
    const specs = [
      {
        id: 'demo-c1',
        name: 'Personal Making',
        color: '#5fc9cf',
        stars: [
          { id: 'd-pm-1', name: '安静的软件应该像一件乐器', en: 'Quiet software should feel like an instrument', core: '不是替你决定下一步，而是把你的注意力稳稳接住。', coreEn: 'Not deciding your next move, but holding your attention steadily.', x: -0.86, y: 0.34, m: 1, d: 14, turns: 6, nodes: 6, branches: 3, supernova: true },
          { id: 'd-pm-2', name: '把语音备忘录当成未烧制的陶土', en: 'Voice notes as unfired clay', core: '刚说出口的句子最诚实，不需要一上来就整理成提纲。', coreEn: 'Spoken fragments are most honest before they are forced into outlines.', x: -0.74, y: 0.51, m: 3, d: 19, turns: 4, nodes: 4, branches: 2 },
          { id: 'd-pm-3', name: '排版节奏决定思考的呼吸速度', en: 'Typography as emotional pacing', core: '行距和衬线字能让一个人慢半拍再回答自己。', coreEn: 'Leading and serif rhythm let you pause half a beat before answering yourself.', x: -0.64, y: 0.39, m: 4, d: 8, turns: 5, nodes: 5, branches: 2 },
          { id: 'd-pm-4', name: '本地优先的私人思维抽屉', en: 'Local-first personal archive', core: '属于自己的草稿不该有被围观的压力。', coreEn: 'Private drafts should never feel like they are performing for an audience.', x: -0.58, y: 0.62, m: 4, d: 22, turns: 3, nodes: 3, branches: 1 },
          { id: 'd-pm-5', name: '用微交互代替弹窗提示', en: 'Micro-interactions over modal alerts', core: '好的反馈像光晕轻轻亮一下，而不是打断你。', coreEn: 'Good feedback glows softly instead of interrupting your flow.', x: -0.45, y: 0.69, m: 7, d: 6, turns: 4, nodes: 4, branches: 2 },
          { id: 'd-pm-6', name: '为未完成的念头保留第二次生命', en: 'Giving unfinished thoughts a second life', core: '三个月前的一句随口记录，换个季节突然就懂了。', coreEn: 'A casual line from three months ago suddenly clicks in another season.', x: -0.52, y: 0.83, m: 9, d: 17, turns: 5, nodes: 4, branches: 3 },
          { id: 'd-pm-7', name: '慢发布仪式：只分享沉淀过的内容', en: 'Slow publishing ritual', core: '把表达和即时反馈解绑，创作会诚实得多。', coreEn: 'Uncoupling expression from instant metrics makes work far more honest.', x: -0.33, y: 0.77, m: 10, d: 3, turns: 2, nodes: 2, branches: 1 },
          { id: 'd-pm-8', name: '手绘草图与代码的混合工作台', en: 'A hybrid bench for ink sketches and code', core: '让不精准的笔触和精准的逻辑留在同一张桌子上。', coreEn: 'Keeping loose ink strokes and crisp logic on the same desk.', x: -0.81, y: 0.66, m: 6, d: 12, turns: 3, nodes: 3, branches: 2 },
          { id: 'd-pm-9', name: '可触摸的物理旋钮界面', en: 'Tactile hardware dials for digital focus', core: '拧动阻尼旋钮切换专注模式，比点菜单有仪式感得多。', coreEn: 'Turning a weighted dial to shift focus feels far more grounded than menus.', x: -0.68, y: 0.78, m: 10, d: 28, turns: 4, nodes: 3, branches: 2 }
        ]
      },
      {
        id: 'demo-c2',
        name: 'Public Building',
        color: '#ff9440',
        stars: [
          { id: 'd-pb-1', name: '高密度城市里的小型创作者客厅', en: 'Small creative salons in dense cities', core: '不需要宏大叙事，只要八个人围着一张桌子展示半成品。', coreEn: 'No grand manifestos — just eight people around a table sharing half-built things.', x: 0.62, y: 0.70, m: 3, d: 11, turns: 7, nodes: 6, branches: 3, supernova: true },
          { id: 'd-pb-2', name: '用粗糙原型代替精修方案去对话', en: 'Public prototypes over polished decks', core: '早一点把真实可点的东西放到桌上，反馈才不是客套。', coreEn: 'Putting something clickable on the table early replaces polite praise with real signal.', x: 0.81, y: 0.57, m: 3, d: 25, turns: 5, nodes: 5, branches: 2 },
          { id: 'd-pb-3', name: '社区修理图书馆与工具漂流', en: 'Neighborhood repair library', core: '借一把电钻往往比社交媒体更容易认识邻居。', coreEn: 'Borrowing a drill introduces you to your street faster than any app.', x: 0.50, y: 0.48, m: 4, d: 14, turns: 3, nodes: 3, branches: 2 },
          { id: 'd-pb-4', name: '给古怪副业的微型资助计划', en: 'Micro-grants for weird side projects', core: '很多好东西死在没人认真说一句“这个值得试试”。', coreEn: 'Too many strange, wonderful ideas die for lack of one sincere "try it."', x: 0.72, y: 0.84, m: 6, d: 28, turns: 4, nodes: 4, branches: 2 },
          { id: 'd-pb-5', name: '陌生人之间的主题明信片交换', en: 'Letters between strangers', core: '慢一点的书信反而能让人卸下防御。', coreEn: 'Slow mail lets strangers drop their guard.', x: 0.90, y: 0.36, m: 9, d: 19, turns: 2, nodes: 2, branches: 1 },
          { id: 'd-pb-6', name: '城市第三空间里的共同专注夜', en: 'Civic third places for quiet co-working', core: '各自做自己的事，但共享同一盏灯的温暖。', coreEn: 'Working separately while sharing the warmth of the same lamp.', x: 0.59, y: 0.25, m: 10, d: 9, turns: 4, nodes: 4, branches: 2 },
          { id: 'd-pb-7', name: '开放工作室之夜：只展示失败版本', en: 'Open studio night for work-in-progress', core: '把弯路摆出来，大家才会真正开始交流方法。', coreEn: 'Showing the detours is what finally turns a showcase into a conversation.', x: 0.42, y: 0.64, m: 10, d: 24, turns: 3, nodes: 3, branches: 1 },
          { id: 'd-pb-8', name: '让城市路牌多一点人情味', en: 'Readable, humane city signage', core: '指引方向的同时，也可以告诉你往前走五分钟有片树荫。', coreEn: 'Wayfinding that also mentions the shade trees five minutes ahead.', x: 0.76, y: 0.14, m: 11, d: 4, turns: 2, nodes: 2, branches: 1 },
          { id: 'd-pb-9', name: '共享食谱墙与街区晚饭局', en: 'Shared recipe wall for block dinners', core: '用一道家常菜把一栋楼里互不相识的人连起来。', coreEn: 'One home-cooked dish linking an entire apartment building.', x: 0.87, y: 0.71, m: 7, d: 15, turns: 3, nodes: 3, branches: 1 },
          { id: 'd-pb-10', name: '公共空间的雨天借伞与留言本', en: 'Rainy-day umbrella exchange & guestbook', core: '每把伞柄上挂一张小卡，记录它去过的街区。', coreEn: 'Every shared umbrella carries a tiny tag logging the neighborhoods it crossed.', x: 0.71, y: 0.40, m: 9, d: 8, turns: 4, nodes: 3, branches: 2 }
        ]
      },
      {
        id: 'demo-c3',
        name: 'Inner Reflection',
        color: '#84d9c4',
        stars: [
          { id: 'd-ir-1', name: '城市只留照片，不留真正的记忆', en: 'The city keeps photos, not memory', core: '我们拍得越多，反而越容易忘记当时风吹过来的温度。', coreEn: 'The more we photograph a street, the faster we forget how the wind felt.', x: -0.49, y: -0.53, m: 1, d: 26, turns: 6, nodes: 6, branches: 3, supernova: true },
          { id: 'd-ir-2', name: '把无聊当成直觉发芽的信号', en: 'Noticing boredom as a signal', core: '每一次急着刷手机，其实都在打断一个快成形的念头。', coreEn: 'Every reflex to check a feed interrupts a half-formed intuition.', x: -0.62, y: -0.42, m: 3, d: 9, turns: 4, nodes: 4, branches: 2 },
          { id: 'd-ir-3', name: '不戴耳机的傍晚散步', en: 'Evening walks without headphones', core: '把声音还给街道后，脑子里的杂音反而安静下来。', coreEn: 'Giving sound back to the street quiets the static inside.', x: -0.40, y: -0.66, m: 4, d: 27, turns: 3, nodes: 3, branches: 1 },
          { id: 'd-ir-4', name: '睡眠是最安静的语义聚类', en: 'Sleep as quiet synthesis', core: '白天想不通的结，醒来时常常自己松开了。', coreEn: 'Knots that resist all afternoon often untangle themselves overnight.', x: -0.56, y: -0.71, m: 6, d: 15, turns: 5, nodes: 4, branches: 2 },
          { id: 'd-ir-5', name: '给微妙的情绪起准确的名字', en: 'Naming subtle moods', core: '一旦说清那种失落不是焦虑而是倦意，它就不那么重了。', coreEn: 'Realizing a heaviness is fatigue rather than dread makes it lighter immediately.', x: -0.71, y: -0.58, m: 7, d: 7, turns: 3, nodes: 3, branches: 2 },
          { id: 'd-ir-6', name: '倾听拖延背后的阻力', en: 'Listening to resistance', core: '不想动手往往不是懒，是方向还没对齐内心。', coreEn: 'Procrastination is rarely laziness — usually a compass slightly off true north.', x: -0.44, y: -0.38, m: 9, d: 21, turns: 4, nodes: 3, branches: 2 },
          { id: 'd-ir-7', name: '为什么旧日记读起来像陌生人写的', en: 'Why old notebooks read like another self', core: '人是在不知不觉间换过好几轮坐标的。', coreEn: 'We silently trade coordinates several times without noticing.', x: -0.31, y: -0.52, m: 12, d: 2, turns: 2, nodes: 2, branches: 1 },
          { id: 'd-ir-8', name: '独处时的时间膨胀感', en: 'How solitude stretches an afternoon', core: '不被切碎的两小时，能装下比一整周还多的余韵。', coreEn: 'Two unbroken hours can hold more resonance than a fragmented week.', x: -0.66, y: -0.78, m: 4, d: 19, turns: 3, nodes: 2, branches: 1 }
        ]
      },
      {
        id: 'demo-c4',
        name: 'World Watching',
        color: '#e6b467',
        stars: [
          { id: 'd-ww-1', name: '咖啡馆如何塑造独处时的安全感', en: 'How cafés shape solitary focus', core: '恰到好处的背景白噪音和边界感，让人既不孤单也不被打扰。', coreEn: 'Just enough ambient murmur to feel accompanied without being interrupted.', x: 0.08, y: -0.36, m: 2, d: 28, turns: 5, nodes: 5, branches: 2, supernova: true },
          { id: 'd-ww-2', name: '旧书店为什么总让人走得更慢', en: 'Why old bookstores feel slower', core: '没有算法推荐的架子，反而给了偶遇留出余地。', coreEn: 'Shelves without recommendation feeds leave room for serendipity.', x: 0.24, y: -0.50, m: 4, d: 16, turns: 4, nodes: 4, branches: 2 },
          { id: 'd-ww-3', name: '路灯色温与夜晚街道的情绪', en: 'Streetlight color and night mood', core: '暖黄钠灯换成冷白 LED 后，整条街的叙事都变了。', coreEn: 'Swapping warm sodium lamps for cold LEDs rewrites a street’s entire mood.', x: 0.19, y: -0.71, m: 6, d: 4, turns: 3, nodes: 3, branches: 1 },
          { id: 'd-ww-4', name: '邀请人多坐五分钟的城市长椅', en: 'Urban benches that invite staying', core: '朝向树荫而不是马路的长椅，会悄悄改变一条街的停留时间。', coreEn: 'Benches facing trees instead of traffic quietly lengthen how long people linger.', x: 0.37, y: -0.81, m: 9, d: 29, turns: 4, nodes: 4, branches: 2 },
          { id: 'd-ww-5', name: '不同季节里早高峰地铁的节奏', en: 'Subway rhythms across seasons', core: '冬天的大衣和夏天的日光，让同一节车厢有不同的呼吸。', coreEn: 'Winter coats and summer glare give the exact same train car a different breath.', x: 0.54, y: -0.76, m: 9, d: 28, turns: 2, nodes: 2, branches: 1 },
          { id: 'd-ww-6', name: '候车室里的等待建筑学', en: 'Architecture of waiting rooms', core: '好的等待空间不催你，而是允许你暂时悬停。', coreEn: 'A generous waiting room does not rush you; it lets you hover.', x: 0.70, y: -0.85, m: 11, d: 14, turns: 3, nodes: 3, branches: 1 },
          { id: 'd-ww-7', name: '菜市场早晨六点的声景地图', en: 'Soundscape of a wet market at 6am', core: '冰块、塑料袋和讨价还价组成城市最真实的节拍器。', coreEn: 'Crushed ice, rustling bags, and banter form the city’s truest metronome.', x: 0.42, y: -0.62, m: 3, d: 21, turns: 3, nodes: 3, branches: 2 },
          { id: 'd-ww-8', name: '雨后便利店玻璃上的倒影剧场', en: 'Reflections on convenience store glass after rain', core: '霓虹在湿漉漉的人行道上拉长，像城市自带的电影滤镜。', coreEn: 'Neon stretched across wet asphalt acts like the city’s own cinema lens.', x: 0.04, y: -0.63, m: 10, d: 5, turns: 2, nodes: 2, branches: 1 }
        ]
      },
      {
        id: 'demo-c5',
        name: 'Threshold & Craft',
        color: '#d9c39e',
        stars: [
          { id: 'd-tc-1', name: '从观察滑向动手的那一瞬间', en: 'When observation turns into making', core: '当你开始嫌弃现状多了一点点不甘心，作品就已经开始了。', coreEn: 'The work begins the exact second quiet noticing tips into restless care.', x: -0.18, y: 0.16, m: 3, d: 18, turns: 6, nodes: 5, branches: 3 },
          { id: 'd-tc-2', name: '品味与手艺之间的时间差', en: 'The gap between taste and craft', core: '焦虑往往来自眼睛已经走远，手还在路上。', coreEn: 'Frustration is usually your eye arriving ahead of your hands.', x: -0.27, y: 0.02, m: 4, d: 7, turns: 4, nodes: 4, branches: 2 },
          { id: 'd-tc-3', name: '同时握住两个相反的隐喻', en: 'Holding two opposing metaphors', core: '既要像档案馆一样克制，又要像宇宙一样有惊奇感。', coreEn: 'Restrained like an archive, yet capable of cosmic wonder.', x: 0.04, y: 0.06, m: 7, d: 23, turns: 5, nodes: 5, branches: 2, supernova: true },
          { id: 'd-tc-4', name: '把碎片攒成一条可回望的线索', en: 'Turning fragments into a body of work', core: '单看都是碎屑，连起来才发现原来自己一整年都在问同一个问题。', coreEn: 'Alone they look like crumbs; connected, they reveal one question asked all year.', x: -0.11, y: -0.09, m: 9, d: 6, turns: 4, nodes: 3, branches: 2 },
          { id: 'd-tc-5', name: '哪些东西值得永远保持私密', en: 'What deserves to stay private', core: '不是每个好想法都要变成公开内容。', coreEn: 'Not every meaningful thought needs to become public output.', x: -0.05, y: 0.25, m: 10, d: 18, turns: 3, nodes: 2, branches: 1 },
          { id: 'd-tc-6', name: '删掉一半元素之后留下的骨架', en: 'The skeleton left after cutting half', core: '真正站得住的设计，往往是在做减法时才显形。', coreEn: 'What truly belongs only appears after you remove half the room.', x: 0.13, y: -0.07, m: 7, d: 12, turns: 4, nodes: 4, branches: 2 }
        ]
      },
      {
        id: 'demo-c6',
        name: 'Sound & Cinema',
        color: '#82ace2',
        stars: [
          { id: 'd-sc-1', name: '电影里沉默的三秒钟比台词更有力', en: 'Three seconds of film silence over dialogue', core: '留白让观众把自己的记忆填进银幕里。', coreEn: 'A held silence lets the viewer project their own memory onto the frame.', x: -0.88, y: -0.18, m: 2, d: 5, turns: 5, nodes: 5, branches: 2, supernova: true },
          { id: 'd-sc-2', name: '用田野录音拼出一张城市季节地图', en: 'Field recordings as a seasonal city map', core: '夏夜蝉鸣和冬日暖气管，比照片更能瞬间召回某一年。', coreEn: 'Cicadas and winter radiator hums summon a year faster than photos.', x: -0.78, y: -0.04, m: 4, d: 22, turns: 4, nodes: 4, branches: 2 },
          { id: 'd-sc-3', name: '百叶窗透进来的午后光线节奏', en: 'Afternoon light paced through blinds', core: '光影移动的速度让人第一次用肉眼看见时间。', coreEn: 'Slowly drifting slats make the passage of time visible.', x: -0.68, y: -0.19, m: 7, d: 30, turns: 3, nodes: 3, branches: 1 },
          { id: 'd-sc-4', name: '为日常散步定制的环境音配乐', en: 'Ambient scores tailored to daily walks', core: '不是隔绝世界，而是给现实轻轻垫一层和声。', coreEn: 'Not blocking out the street, just laying a soft harmonic bed beneath it.', x: -0.92, y: -0.35, m: 9, d: 14, turns: 4, nodes: 3, branches: 2 },
          { id: 'd-sc-5', name: '雨滴敲在铁皮屋檐上的拟音美学', en: 'Foley aesthetics of rain on tin roofs', core: '最让人安心的声音往往带着一点不规则的颗粒感。', coreEn: 'The most comforting sounds carry slight, irregular grain.', x: -0.81, y: -0.31, m: 11, d: 9, turns: 2, nodes: 2, branches: 1 }
        ]
      },
      {
        id: 'demo-c7',
        name: 'Play & Speculation',
        color: '#e58f7c',
        stars: [
          { id: 'd-ps-1', name: '没有胜负条件的散步微游戏', en: 'A walking micro-game with no win state', core: '规则只是“找到三个被植物吞掉的栏杆”，游戏就成立了。', coreEn: 'One rule — find three fences reclaimed by ivy — turns a block into play.', x: 0.34, y: 0.24, m: 3, d: 19, turns: 5, nodes: 5, branches: 3, supernova: true },
          { id: 'd-ps-2', name: '虚构一座只存在于雨天的地铁站', en: 'A fictional subway station open only in rain', core: '用地图学和时刻表去写短篇小说。', coreEn: 'Writing short fiction through transit maps and timetables.', x: 0.45, y: 0.08, m: 4, d: 12, turns: 4, nodes: 4, branches: 2 },
          { id: 'd-ps-3', name: '口袋大小的凸版印刷独立小志', en: 'Pocket-sized letterpress zines', core: '八页纸的限制反而逼出最锋利的表达。', coreEn: 'Eight folded pages force sharper ideas than an infinite canvas.', x: 0.25, y: 0.09, m: 6, d: 21, turns: 3, nodes: 3, branches: 2 },
          { id: 'd-ps-4', name: '用旧钟表零件做微型桌面机械玩具', en: 'Tiny kinetic desk toys from watch parts', core: '不解决任何效率问题，只负责在发呆时轻轻摆动。', coreEn: 'Solves zero productivity problems; simply rocks gently while you think.', x: 0.48, y: -0.08, m: 7, d: 3, turns: 3, nodes: 2, branches: 1 },
          { id: 'd-ps-5', name: '如果每个浏览器标签页都会慢慢褪色', en: 'What if browser tabs gently faded with age', core: '让数字世界也拥有纸张发黄的自然代谢。', coreEn: 'Giving digital clutter the natural patina of yellowing paper.', x: 0.35, y: -0.05, m: 12, d: 11, turns: 4, nodes: 4, branches: 2 }
        ]
      },
      {
        id: 'demo-drift',
        name: 'Drifting',
        color: '#aebccc',
        drift: true,
        stars: [
          { id: 'd-dr-1', name: '凌晨三点冰箱的嗡嗡声', en: 'The fridge hum at 3am', core: '只记下了一句，还没想好它想说什么。', coreEn: 'A single late-night note, still waiting to unfold.', x: -0.94, y: 0.06, m: 1, d: 8, turns: 1, nodes: 1, branches: 0 },
          { id: 'd-dr-2', name: '如果雨有不同的方言', en: 'If rain had regional dialects', core: '一闪而过的比喻。', coreEn: 'A passing metaphor caught mid-stride.', x: -0.19, y: -0.87, m: 3, d: 30, turns: 1, nodes: 1, branches: 0 },
          { id: 'd-dr-3', name: '电梯里的沉默礼仪', en: 'Elevator silence etiquette', core: '还没展开。', coreEn: 'An unexpanded micro-observation.', x: 0.92, y: -0.12, m: 5, d: 2, turns: 1, nodes: 1, branches: 0 },
          { id: 'd-dr-4', name: '收集陌生人的购物清单', en: 'Collecting strangers’ shopping lists', core: '有点怪，但很想试试。', coreEn: 'Slightly odd, quietly compelling.', x: 0.93, y: 0.05, m: 6, d: 11, turns: 2, nodes: 1, branches: 0 },
          { id: 'd-dr-5', name: '旧钥匙都打开过什么门', en: 'What old keys once opened', core: '一个画面，先放着。', coreEn: 'Just an image, kept warm for later.', x: -0.37, y: 0.42, m: 7, d: 19, turns: 1, nodes: 1, branches: 0 },
          { id: 'd-dr-6', name: '给云起名字的人', en: 'People who name clouds', core: '想到就记下。', coreEn: 'Captured on impulse.', x: 0.28, y: 0.88, m: 8, d: 25, turns: 1, nodes: 1, branches: 0 },
          { id: 'd-dr-7', name: '为什么手写会让人更诚实', en: 'Why handwriting feels more honest', core: '还在发芽。', coreEn: 'Still germinating.', x: -0.14, y: 0.85, m: 10, d: 2, turns: 2, nodes: 2, branches: 0 },
          { id: 'd-dr-8', name: '夏天最后一次游泳的感觉', en: 'The last swim of summer', core: '只是一种感觉。', coreEn: 'Pure sensory trace.', x: -0.86, y: 0.86, m: 9, d: 1, turns: 1, nodes: 1, branches: 0 },
          { id: 'd-dr-9', name: '路边被遗忘的公用电话', en: 'Forgotten street payphones', core: '还没想清楚。', coreEn: 'Half-formed curiosity.', x: -0.84, y: -0.82, m: 12, d: 9, turns: 1, nodes: 1, branches: 0 },
          { id: 'd-dr-10', name: '为什么机场的咖啡总带着出发的味道', en: 'Why airport coffee tastes like departure', core: '登机口随手记。', coreEn: 'Jotted down at the boarding gate.', x: 0.87, y: -0.78, m: 4, d: 3, turns: 1, nodes: 1, branches: 0 },
          { id: 'd-dr-11', name: '把一天拆成三个光影章节', en: 'Splitting a day into three chapters of light', core: '早光、午影、暮色。', coreEn: 'Morning glare, noon shadow, dusk.', x: -0.16, y: -0.32, m: 11, d: 27, turns: 2, nodes: 1, branches: 0 },
          { id: 'd-dr-12', name: '书页折角背后的阅读情绪', en: 'Dog-eared pages as emotional bookmarks', core: '比划线更私密的记号。', coreEn: 'More intimate than a highlight.', x: 0.14, y: -0.89, m: 7, d: 11, turns: 1, nodes: 1, branches: 0 }
        ]
      }
    ];

    const allPoints = [];
    const clusters = specs.map(spec => {
      const points = spec.stars.map(star => {
        const createdAt = ts(star.m, star.d);
        const idea = {
          id: star.id,
          name: isEn ? star.en : star.name,
          type: star.supernova ? 'supernova' : 'star',
          createdAt,
          updatedAt: createdAt,
          card: {
            core: isEn ? (star.coreEn || star.core) : star.core,
            branches: Array.from({ length: star.branches || 1 }, (_, i) => `branch-${i}`)
          },
          nodes: Array.from({ length: star.nodes || 2 }, (_, i) => ({ id: `${star.id}-n${i}`, text: '' })),
          chatHistory: Array.from({ length: (star.turns || 2) * 2 }, (_, i) => ({ role: i % 2 === 0 ? 'user' : 'assistant', content: 'x' }))
        };
        const pt = { id: star.id, idea, x: star.x, y: star.y, layoutX: star.x, layoutY: star.y };
        allPoints.push(pt);
        return pt;
      });
      const centroid = {
        x: points.reduce((sum, p) => sum + p.x, 0) / points.length,
        y: points.reduce((sum, p) => sum + p.y, 0) / points.length
      };
      return {
        id: spec.id,
        name: spec.name,
        color: spec.color,
        centroid,
        points,
        layoutPoints: points,
        isConstellation: !spec.drift,
        edges: spec.drift ? [] : DrawerAtlasSpace.minimumSpanningTree(points),
        firstTimestamp: Math.min(...points.map(p => p.idea.createdAt))
      };
    });

    const terraRegions = [
      {
        id: 'demo-terra-1',
        x: 0.08,
        y: 0.58,
        radius: 0.19,
        name: 'Make & Begin',
        starter: isEn
          ? 'What is one small thing you could build this week before it feels ready?'
          : '如果不需要等它完全成熟，这周你能先亲手做出哪件最小的东西？',
        alternatives: isEn
          ? ['Turn one quiet observation into a 1-day prototype.', 'Invite one friend to test an unfinished sketch.']
          : ['把一个安静的观察，压缩成一天能做出来的粗糙原型。', '找一个信任的朋友，看看你最未完成的那版草稿。']
      },
      {
        id: 'demo-terra-2',
        x: 0.72,
        y: -0.43,
        radius: 0.18,
        name: 'Shared Rituals',
        starter: isEn
          ? 'Which solitary habit of yours might feel richer if practiced alongside others?'
          : '你那些习惯独自完成的观察与散步，哪一件如果和别人一起做会完全不同？',
        alternatives: isEn
          ? ['Host a 45-minute silent reading or sketching walk.', 'Collect three people’s notes on the same street corner.']
          : ['发起一次 45 分钟不说话的城市散步或共同速写。', '请三个人写下对同一个街角的不同记忆。']
      }
    ];

    return {
      points: allPoints,
      clusters,
      bridges: buildClusterBridges(clusters.filter(cluster => cluster.isConstellation)),
      terraRegions,
      vectorDimension: 0,
      simulatedDemo: true
    };
  }

  function ensureDemoToggle() {
    const wrap = document.getElementById('atlasCanvasWrap');
    if (!wrap) return;
    let btn = document.getElementById('atlasDemoToggle');
    if (!btn) {
      btn = document.createElement('button');
      btn.id = 'atlasDemoToggle';
      btn.type = 'button';
      btn.className = 'atlas-demo-toggle';
      btn.addEventListener('click', () => toggleDemo());
      wrap.appendChild(btn);
    }
    btn.classList.toggle('active', atlasDemoActive);
    btn.setAttribute('aria-pressed', String(atlasDemoActive));
    btn.setAttribute('aria-label', '✦');
    btn.textContent = '✦';
  }

  function setDemo(enabled, options = {}) {
    atlasDemoActive = Boolean(enabled);
    if (!options.silent) window.DrawerWorldWindow?.setDemo?.(atlasDemoActive, { silent: true });
    if (atlasDemoActive) {
      if (atlasGuideTimer) clearTimeout(atlasGuideTimer);
      atlasGuideTimer = null;
      atlasGuideActive = false;
      const guide = document.getElementById('atlasConceptGuide');
      guide?.classList.remove('show');
      guide?.setAttribute('aria-hidden', 'true');
    }
    selectedTerraId = null;
    closeExpedition();
    atlasData = null;
    const expKicker = document.querySelector('#atlasExpedition .atlas-expedition-kicker');
    if (expKicker) expKicker.textContent = t('🧭 启程探索', '🧭 CHART AN EXPEDITION');
    const expQ = document.querySelector('#atlasExpedition .atlas-expedition-question > div');
    if (expQ) expQ.textContent = t('启程之问', 'STARTER QUESTION');
    const expAlt = document.querySelector('#atlasExpedition .atlas-expedition-alternatives > div');
    if (expAlt) expAlt.textContent = t('或者试试', 'OR TRY');
    ensureDemoToggle();
    renderAtlas(true);
  }

  function toggleDemo() {
    setDemo(!atlasDemoActive);
  }

  function axisText(svg, xPos, yPos, text, anchor = 'middle') {
    svg.append('text')
      .attr('class', 'atlas-axis-label')
      .attr('x', xPos)
      .attr('y', yPos)
      .attr('text-anchor', anchor)
      .attr('fill', 'rgba(246,245,243,.42)')
      .attr('font-family', 'Space Mono, monospace')
      .attr('font-size', 9)
      .attr('letter-spacing', '.12em')
      .text(text);
  }

  function showAtlasTooltip(event, point) {
    const tooltip = document.getElementById('atlasTooltip');
    const wrap = document.getElementById('atlasCanvasWrap');
    if (!tooltip || !wrap) return;
    const rect = wrap.getBoundingClientRect();
    const left = Math.min(rect.width - 266, Math.max(12, event.clientX - rect.left + 13));
    const top = Math.min(rect.height - 130, Math.max(12, event.clientY - rect.top + 13));
    tooltip.style.left = `${left}px`;
    tooltip.style.top = `${top}px`;
    tooltip.innerHTML = `<strong>${esc(point.idea.name)}</strong><p>${esc(point.idea.card?.core || t('这个点子还没有充分展开。', 'This idea is still underdeveloped.'))}</p><small>${getCosmicTypeLabel(getIdeaCosmicType(point.idea))} · ${getIdeaUserTurnCount(point.idea)} ${t('轮对话', 'turns')}</small>`;
    tooltip.classList.add('show');
  }

  function hideAtlasTooltip() {
    document.getElementById('atlasTooltip')?.classList.remove('show');
  }

  function renderAtlasSvg(data) {
    const wrap = document.getElementById('atlasCanvasWrap');
    if (!wrap || typeof d3 === 'undefined') return;
    ensureDemoToggle();
    const width = wrap.clientWidth || 900;
    const height = wrap.clientHeight || 620;
    const reservePanel = selectedTerraId && width > 980 ? 410 : 0;
    const plot = {
      left: width > 620 ? 116 : 48,
      right: Math.max(width > 620 ? 340 : 200, width - reservePanel - (width > 620 ? 116 : 48)),
      top: width > 900 ? 148 : (width > 620 ? 162 : 128),
      bottom: height - (width > 620 ? 92 : 96)
    };
    const x = mapFactory(-1, 1, plot.left, plot.right);
    const y = mapFactory(-1, 1, plot.bottom, plot.top);

    const guide = document.getElementById('atlasConceptGuide');
    if (guide && data.conceptPreview) {
      let guideX = plot.left + 38;
      let guideY = plot.top + 46;
      let connectorX = data.points[0] ? x(data.points[0].x) : x(0);
      let connectorY = data.points[0] ? y(data.points[0].y) : y(0);
      if (data.conceptPhase === 2) {
        const edge = data.clusters.flatMap(cluster => cluster.edges || [])[0];
        if (edge) {
          connectorX = (x(edge.source.layoutX) + x(edge.target.layoutX)) / 2;
          connectorY = (y(edge.source.layoutY) + y(edge.target.layoutY)) / 2;
          guideX = connectorX + 140;
          guideY = connectorY - 124;
        }
      } else if (data.conceptPhase === 3 && data.terraRegions[0]) {
        connectorX = x(data.terraRegions[0].x);
        connectorY = y(data.terraRegions[0].y);
        guideX = connectorX + 150;
        guideY = connectorY - 72;
      }
      const guideWidth = Math.min(300, Math.max(220, width * 0.24));
      const guideLeft = Math.max(24, Math.min(width - guideWidth - 24, guideX));
      const guideTop = Math.max(92, Math.min(height - 150, guideY));
      guide.style.width = `${guideWidth}px`;
      guide.style.left = `${guideLeft}px`;
      guide.style.top = `${guideTop}px`;
      window.positionSceneGuideConnector?.(guide, connectorX, connectorY, guideLeft, guideTop, guideWidth);
    }

    const svg = d3.select('#atlasSvg');
    svg.attr('viewBox', `0 0 ${width} ${height}`)
      .classed('atlas-concept-preview', Boolean(data.conceptPreview))
      .selectAll('*').remove();

    const defs = svg.append('defs');

    const glowFilter = defs.append('filter')
      .attr('id', 'atlasStarGlow')
      .attr('x', '-80%').attr('y', '-80%')
      .attr('width', '260%').attr('height', '260%');
    glowFilter.append('feGaussianBlur').attr('stdDeviation', '2.6').attr('result', 'blur');
    const merge = glowFilter.append('feMerge');
    merge.append('feMergeNode').attr('in', 'blur');
    merge.append('feMergeNode').attr('in', 'SourceGraphic');

    const hatch = defs.append('pattern')
      .attr('id', 'atlasTerraHatch')
      .attr('width', 9).attr('height', 9)
      .attr('patternUnits', 'userSpaceOnUse')
      .attr('patternTransform', 'rotate(38)');
    hatch.append('line')
      .attr('x1', 0).attr('y1', 0).attr('x2', 0).attr('y2', 9)
      .attr('stroke', 'rgba(246,245,243,0.036)')
      .attr('stroke-width', 1);

    const addCloudFilter = (id, seed, frequency, scale, blur) => {
      const filter = defs.append('filter')
        .attr('id', id)
        .attr('x', '-60%').attr('y', '-60%')
        .attr('width', '220%').attr('height', '220%');
      filter.append('feTurbulence')
        .attr('type', 'fractalNoise')
        .attr('baseFrequency', frequency)
        .attr('numOctaves', 3)
        .attr('seed', seed)
        .attr('result', 'noise');
      filter.append('feDisplacementMap')
        .attr('in', 'SourceGraphic')
        .attr('in2', 'noise')
        .attr('scale', scale)
        .attr('xChannelSelector', 'R')
        .attr('yChannelSelector', 'G')
        .attr('result', 'warped');
      filter.append('feGaussianBlur').attr('in', 'warped').attr('stdDeviation', blur);
    };
    data.clusters.forEach((cluster, idx) => addCloudFilter(`atlasCloud-${idx}`, 3 + idx * 7, '0.02', 34, 6));
    [['atlasAuraBlur', 7], ['atlasAuraBlurSoft', 3]].forEach(([id, deviation]) => {
      defs.append('filter')
        .attr('id', id)
        .attr('x', '-150%').attr('y', '-150%')
        .attr('width', '400%').attr('height', '400%')
        .append('feGaussianBlur')
        .attr('stdDeviation', deviation);
    });
    const softBlur = defs.append('filter').attr('id', 'atlasSoftBlur').attr('x', '-100%').attr('y', '-100%').attr('width', '300%').attr('height', '300%');
    softBlur.append('feGaussianBlur').attr('stdDeviation', 1.8);

    data.clusters.forEach((cluster, idx) => {
      const grad = defs.append('radialGradient')
        .attr('id', `atlasNebula-${idx}`)
        .attr('cx', '50%').attr('cy', '50%').attr('r', '50%');
      grad.append('stop').attr('offset', '0%').attr('stop-color', cluster.color).attr('stop-opacity', 0.05);
      grad.append('stop').attr('offset', '52%').attr('stop-color', cluster.color).attr('stop-opacity', 0.022);
      grad.append('stop').attr('offset', '100%').attr('stop-color', cluster.color).attr('stop-opacity', 0);
    });

    // 1. Irregular sky: a warped Milky Way band, dark dust lane, clumped dust, far galaxies
    const sky = svg.append('g').attr('class', 'atlas-sky').attr('pointer-events', 'none');
    const bandAngle = -21;
    const bandRad = (bandAngle * Math.PI) / 180;
    const bandCx = width * 0.5;
    const bandCy = height * 0.53;
    const bandLength = Math.hypot(width, height) * 0.62;
    const bandThickness = Math.max(70, height * 0.13);
    const gaussianish = seed => (
      stableUnit(`${seed}:a`) + stableUnit(`${seed}:b`) + stableUnit(`${seed}:c`) - 1.5
    ) / 1.5;
    const dustLayer = sky.append('g').attr('class', 'atlas-bg-dust');
    const putDust = (px, py, seed, boost = 0) => {
      if (!Number.isFinite(px) || !Number.isFinite(py) || px < 18 || py < 18 || px > width - 18 || py > height - 18) return;
      const rr = stableUnit(`${seed}:r`);
      const rt = stableUnit(`${seed}:t`);
      const dot = dustLayer.append('circle')
        .attr('cx', px).attr('cy', py)
        .attr('r', 0.3 + rr * (0.7 + boost * 0.5))
        .attr('fill', rt > 0.74 ? '#c7dce8' : (rt < 0.18 ? '#f2d0a8' : '#eee9df'))
        .attr('fill-opacity', 0.08 + rr * 0.2 + boost * 0.12);
      if (rt > 0.93) {
        dot.attr('class', 'atlas-dust-twinkle').style('animation-delay', `${(rr * 5).toFixed(2)}s`);
      }
    };
    const uniformCount = width > 720 ? 210 : 110;
    for (let i = 0; i < uniformCount; i++) {
      putDust(stableUnit(`u-x-${i}`) * width, stableUnit(`u-y-${i}`) * height, `u-${i}`);
    }
    const bandCount = width > 720 ? 300 : 140;
    for (let i = 0; i < bandCount; i++) {
      const along = (stableUnit(`b-a-${i}`) - 0.5) * 2 * bandLength * 0.95;
      const across = gaussianish(`b-c-${i}`) * bandThickness * (0.6 + stableUnit(`b-w-${i}`) * 0.7);
      putDust(
        bandCx + Math.cos(bandRad) * along - Math.sin(bandRad) * across,
        bandCy + Math.sin(bandRad) * along + Math.cos(bandRad) * across,
        `b-${i}`,
        Math.max(0, 1 - Math.abs(across) / bandThickness) * 0.6
      );
    }
    // a few irregular clumps scattered off-band
    for (let c = 0; c < 7; c++) {
      const clumpX = (0.12 + stableUnit(`clump-x-${c}`) * 0.76) * width;
      const clumpY = (0.18 + stableUnit(`clump-y-${c}`) * 0.66) * height;
      const clumpR = 18 + stableUnit(`clump-r-${c}`) * 34;
      for (let i = 0; i < 22; i++) {
        putDust(
          clumpX + gaussianish(`k-${c}-${i}-x`) * clumpR,
          clumpY + gaussianish(`k-${c}-${i}-y`) * clumpR * 0.7,
          `k-${c}-${i}`,
          0.2
        );
      }
    }
    // faint star fields gathered around every idea
    data.points.forEach(pt => {
      const px = x(pt.layoutX ?? pt.x);
      const py = y(pt.layoutY ?? pt.y);
      for (let i = 0; i < 7; i++) {
        const spread = 26 + stableUnit(`${pt.id}:fs-s-${i}`) * 34;
        putDust(
          px + gaussianish(`${pt.id}:fs-x-${i}`) * spread,
          py + gaussianish(`${pt.id}:fs-y-${i}`) * spread,
          `${pt.id}:fs-${i}`,
          0.15
        );
      }
    });
    // far-away galaxies: tiny tilted smudges
    [[0.9, 0.2, 18, 0.9], [0.11, 0.62, 13, -0.5], [0.66, 0.9, 10, 0.3], [0.34, 0.14, 8, 1.2]].forEach(([fx, fy, size, tilt], i) => {
      const gx = fx * width;
      const gy = fy * height;
      const galaxy = sky.append('g').attr('transform', `translate(${gx},${gy}) rotate(${tilt * 57.3})`);
      galaxy.append('ellipse').attr('rx', size).attr('ry', size * 0.32)
        .attr('fill', i % 2 ? '#bcd6e6' : '#f0d6b4').attr('fill-opacity', 0.16)
        .attr('filter', 'url(#atlasSoftBlur)');
      galaxy.append('ellipse').attr('rx', size * 0.38).attr('ry', size * 0.13)
        .attr('fill', '#fff6e8').attr('fill-opacity', 0.28)
        .attr('filter', 'url(#atlasSoftBlur)');
      galaxy.append('circle').attr('r', 0.9).attr('fill', '#fffaf0').attr('fill-opacity', 0.75);
    });
    // a handful of bright foreground stars with diffraction spikes
    [[0.07, 0.3], [0.95, 0.74], [0.47, 0.06], [0.28, 0.93]].forEach(([fx, fy], i) => {
      const sx = fx * width;
      const sy = fy * height;
      const arm = 5 + stableUnit(`spike-${i}`) * 6;
      sky.append('path')
        .attr('d', `M${sx - arm},${sy} L${sx + arm},${sy} M${sx},${sy - arm} L${sx},${sy + arm}`)
        .attr('stroke', '#f4efe6').attr('stroke-opacity', 0.32).attr('stroke-width', 0.6);
      sky.append('circle').attr('cx', sx).attr('cy', sy).attr('r', 1.15)
        .attr('fill', '#fffaf2').attr('fill-opacity', 0.85);
    });

    // 2. Precision Astrolabe / Celestial Chart Reference Grid
    const centerX = x(0);
    const centerY = y(0);
    const maximumRadius = Math.min(centerX - plot.left, plot.right - centerX, centerY - plot.top, plot.bottom - centerY);
    const reference = svg.append('g').attr('class', 'atlas-astrolabe').attr('fill', 'none').attr('pointer-events', 'none');

    reference.append('ellipse')
      .attr('cx', centerX)
      .attr('cy', centerY)
      .attr('rx', maximumRadius * 1.38)
      .attr('ry', maximumRadius * 0.62)
      .attr('transform', `rotate(-16 ${centerX} ${centerY})`)
      .attr('stroke', 'rgba(238,231,218,.045)')
      .attr('stroke-dasharray', '2,8');

    [
      { scale: 0.34, opacity: 0.085, dash: null },
      { scale: 0.67, opacity: 0.075, dash: '3,6' },
      { scale: 1.0, opacity: 0.135, dash: null }
    ].forEach(ring => {
      const circle = reference.append('circle')
        .attr('cx', centerX)
        .attr('cy', centerY)
        .attr('r', maximumRadius * ring.scale)
        .attr('stroke', `rgba(238,231,218,${ring.opacity})`)
        .attr('stroke-width', ring.scale === 1 ? 0.9 : 0.75);
      if (ring.dash) circle.attr('stroke-dasharray', ring.dash);
    });

    for (let deg = 0; deg < 360; deg += 5) {
      const rad = (deg * Math.PI) / 180;
      const isCardinal = deg % 90 === 0;
      const isMajor = deg % 30 === 0;
      const tickLen = isCardinal ? 9 : (isMajor ? 6 : 3);
      const rOuter = maximumRadius;
      const rInner = maximumRadius - tickLen;
      reference.append('line')
        .attr('x1', centerX + Math.cos(rad) * rInner)
        .attr('y1', centerY + Math.sin(rad) * rInner)
        .attr('x2', centerX + Math.cos(rad) * rOuter)
        .attr('y2', centerY + Math.sin(rad) * rOuter)
        .attr('stroke', isCardinal ? 'rgba(244,196,134,.34)' : (isMajor ? 'rgba(238,231,218,.18)' : 'rgba(238,231,218,.08)'))
        .attr('stroke-width', isCardinal ? 1 : 0.7);
    }

    const diagR = maximumRadius * 0.96;
    [45, 135].forEach(deg => {
      const rad = (deg * Math.PI) / 180;
      reference.append('line')
        .attr('x1', centerX - Math.cos(rad) * diagR)
        .attr('y1', centerY - Math.sin(rad) * diagR)
        .attr('x2', centerX + Math.cos(rad) * diagR)
        .attr('y2', centerY + Math.sin(rad) * diagR)
        .attr('stroke', 'rgba(238,231,218,.032)')
        .attr('stroke-dasharray', '2,8');
    });

    const axisLeft = Math.max(28, plot.left - 36);
    const axisRight = Math.min(width - reservePanel - 28, plot.right + 36);
    const axisTop = Math.max(96, plot.top - 18);
    const axisBottom = Math.min(height - 56, plot.bottom + 18);
    reference.append('line').attr('x1', axisLeft).attr('x2', axisRight).attr('y1', centerY).attr('y2', centerY)
      .attr('stroke', 'rgba(238,231,218,.095)').attr('stroke-width', 0.8);
    reference.append('line').attr('x1', centerX).attr('x2', centerX).attr('y1', axisTop).attr('y2', axisBottom)
      .attr('stroke', 'rgba(238,231,218,.095)').attr('stroke-width', 0.8);

    reference.append('circle').attr('cx', centerX).attr('cy', centerY).attr('r', 4.5)
      .attr('stroke', 'rgba(244,196,134,.28)').attr('stroke-width', 0.75);
    reference.append('circle').attr('cx', centerX).attr('cy', centerY).attr('r', 1.2)
      .attr('fill', 'rgba(244,196,134,.45)');

    axisText(svg, axisLeft, centerY - 10, t('向内 · SELF', 'INWARD · SELF'), 'start');
    axisText(svg, axisRight, centerY - 10, t('向外 · WORLD', 'OUTWARD · WORLD'), 'end');
    axisText(svg, centerX, axisTop - 10, t('产出 · MAKE / ACT', 'OUTPUT · MAKE / ACT'), 'middle');
    axisText(svg, centerX, axisBottom + 16, t('吸收 · NOTICE / UNDERSTAND', 'ABSORB · NOTICE / UNDERSTAND'), 'middle');

    // 3. Organic territories: warped nebula clouds + hand-drawn wobbly contours
    const territoryLayer = svg.append('g').attr('class', 'atlas-territories').attr('pointer-events', 'none');
    const blobLine = d3.line().curve(d3.curveCatmullRomClosed.alpha(0.5));
    const organicBlob = (cluster, padding, wobble, scale = 1) => {
      const cx = x(cluster.centroid.x);
      const cy = y(cluster.centroid.y);
      const pts = cluster.layoutPoints.map(pt => [x(pt.layoutX) - cx, y(pt.layoutY) - cy]);
      const steps = 30;
      let radii = Array.from({ length: steps }, (_, k) => {
        const ang = (k / steps) * Math.PI * 2;
        const cos = Math.cos(ang);
        const sin = Math.sin(ang);
        let extent = 18;
        pts.forEach(([dx, dy]) => {
          const proj = dx * cos + dy * sin;
          const perp = Math.abs(-dx * sin + dy * cos);
          extent = Math.max(extent, proj - perp * 0.42);
        });
        return extent + padding + (stableUnit(`${cluster.id}:wob:${k}`) - 0.5) * wobble;
      });
      for (let pass = 0; pass < 2; pass++) {
        radii = radii.map((r, k) => (radii[(k + steps - 1) % steps] + r * 2 + radii[(k + 1) % steps]) / 4);
      }
      return blobLine(radii.map((r, k) => {
        const ang = (k / steps) * Math.PI * 2;
        return [cx + Math.cos(ang) * r * scale, cy + Math.sin(ang) * r * scale];
      }));
    };
    data.clusters.forEach((cluster, idx) => {
      if (!cluster.isConstellation || cluster.layoutPoints.length < 2) return;
      const cx = x(cluster.centroid.x);
      const cy = y(cluster.centroid.y);
      const maxDist = Math.max(
        52,
        ...cluster.layoutPoints.map(pt => Math.hypot(x(pt.layoutX) - cx, y(pt.layoutY) - cy))
      );
      territoryLayer.append('circle')
        .attr('cx', cx).attr('cy', cy)
        .attr('r', maxDist + 54)
        .attr('fill', `url(#atlasNebula-${idx})`);
      // edgeless haze: many overlapping soft glows that follow the constellation shape
      const haze = defs.append('radialGradient')
        .attr('id', `atlasHaze-${idx}`)
        .attr('cx', '50%').attr('cy', '50%').attr('r', '50%');
      [[0, 0.075], [0.3, 0.045], [0.6, 0.016], [0.82, 0.004], [1, 0]].forEach(([offset, opacity]) => {
        haze.append('stop').attr('offset', `${offset * 100}%`).attr('stop-color', cluster.color).attr('stop-opacity', opacity);
      });
      const hazeSpots = [];
      cluster.layoutPoints.forEach(pt => {
        hazeSpots.push({ x: x(pt.layoutX), y: y(pt.layoutY), r: 46 + ideaDepthRatio(pt.idea) * 34, key: pt.id });
      });
      (cluster.edges || []).forEach(edge => {
        hazeSpots.push({
          x: (x(edge.source.layoutX) + x(edge.target.layoutX)) / 2,
          y: (y(edge.source.layoutY) + y(edge.target.layoutY)) / 2,
          r: 40,
          key: `${edge.source.id}-${edge.target.id}`
        });
      });
      hazeSpots.forEach(spot => {
        if (!Number.isFinite(spot.x) || !Number.isFinite(spot.y)) return;
        const jx = (stableUnit(`${spot.key}:hx`) - 0.5) * 18;
        const jy = (stableUnit(`${spot.key}:hy`) - 0.5) * 18;
        territoryLayer.append('circle')
          .attr('cx', spot.x + jx)
          .attr('cy', spot.y + jy)
          .attr('r', spot.r * (0.85 + stableUnit(`${spot.key}:hr`) * 0.4))
          .attr('fill', `url(#atlasHaze-${idx})`);
      });
    });

    // 4. Terra Incognita (Uncharted Regions)
    const semanticXRadius = (plot.right - plot.left) / 2;
    const semanticYRadius = (plot.bottom - plot.top) / 2;
    const terraLayer = svg.append('g');
    const terraGroups = terraLayer.selectAll('g')
      .data(data.terraRegions)
      .join('g')
      .attr('class', region => `atlas-terra ${region.id === selectedTerraId ? 'selected' : ''}`)
      .attr('transform', region => `translate(${x(region.x)},${y(region.y)})`)
      .attr('cursor', 'pointer')
      .on('click', (_, region) => selectTerra(region.id));

    terraGroups.append('ellipse')
      .attr('class', 'atlas-terra-outer')
      .attr('rx', region => Math.max(width > 620 ? 64 : 44, region.radius * semanticXRadius * 0.92))
      .attr('ry', region => Math.max(width > 620 ? 50 : 36, region.radius * semanticYRadius * 0.92))
      .attr('fill', region => region.id === selectedTerraId ? 'rgba(255,148,64,.045)' : 'url(#atlasTerraHatch)')
      .attr('stroke', region => region.id === selectedTerraId ? '#ff9440' : 'rgba(238,231,218,.24)')
      .attr('stroke-width', region => region.id === selectedTerraId ? 1.35 : 0.95)
      .attr('stroke-dasharray', '5,6');

    terraGroups.append('ellipse')
      .attr('rx', region => Math.max(width > 620 ? 48 : 32, region.radius * semanticXRadius * 0.74))
      .attr('ry', region => Math.max(width > 620 ? 36 : 26, region.radius * semanticYRadius * 0.74))
      .attr('fill', 'none')
      .attr('stroke', region => region.id === selectedTerraId ? 'rgba(255,148,64,.35)' : 'rgba(238,231,218,.08)')
      .attr('stroke-width', 0.7)
      .attr('stroke-dasharray', '2,6');

    terraGroups.append('path')
      .attr('d', 'M-6,0 L6,0 M0,-6 L0,6')
      .attr('transform', 'translate(0,-20)')
      .attr('stroke', region => region.id === selectedTerraId ? 'rgba(255,148,64,.72)' : 'rgba(238,231,218,.22)')
      .attr('stroke-width', 0.75);

    terraGroups.append('text')
      .attr('y', -2)
      .attr('text-anchor', 'middle')
      .attr('fill', region => region.id === selectedTerraId ? 'rgba(255,148,64,.95)' : 'rgba(246,245,243,.42)')
      .attr('font-family', 'Georgia, Noto Serif SC, serif')
      .attr('font-size', width > 620 ? 12.5 : 10.5)
      .attr('font-style', 'italic')
      .text('terra incognita');

    terraGroups.append('text')
      .attr('y', 16)
      .attr('text-anchor', 'middle')
      .attr('fill', region => region.id === selectedTerraId ? 'rgba(255,148,64,.72)' : 'rgba(246,245,243,.26)')
      .attr('font-family', 'Space Mono, monospace')
      .attr('font-size', 8)
      .attr('letter-spacing', '.14em')
      .text((region, idx) => `0${idx + 1} · ${String(region.name || '').toUpperCase()}`);

    // 5. Cross-Cluster Stardust Bridges
    if (!data.conceptPreview) {
      const bridgeLayer = svg.append('g').attr('class', 'atlas-bridges').attr('pointer-events', 'none');
      (data.bridges || []).forEach((bridge, bridgeIndex) => {
        const startX = x(bridge.source.layoutX);
        const startY = y(bridge.source.layoutY);
        const endX = x(bridge.target.layoutX);
        const endY = y(bridge.target.layoutY);
        const dx = endX - startX;
        const dy = endY - startY;
        const length = Math.max(1, Math.hypot(dx, dy));
        const bend = (stableUnit(`${bridge.left.id}:${bridge.right.id}:bend`) - 0.5) * 52;
        const controlX = (startX + endX) / 2 - (dy / length) * bend;
        const controlY = (startY + endY) / 2 + (dx / length) * bend;
        const bridgeColor = d3.interpolateRgb(bridge.left.color, bridge.right.color)(0.5);
        bridgeLayer.append('path')
          .attr('d', `M${startX},${startY} Q${controlX},${controlY} ${endX},${endY}`)
          .attr('fill', 'none')
          .attr('stroke', bridgeColor)
          .attr('stroke-width', 0.7)
          .attr('stroke-opacity', 0.18)
          .attr('stroke-dasharray', '2,6');
        const dust = Array.from({ length: 9 }, (_, index) => {
          const tValue = (index + 1) / 10;
          const inverse = 1 - tValue;
          return {
            x: inverse * inverse * startX + 2 * inverse * tValue * controlX + tValue * tValue * endX,
            y: inverse * inverse * startY + 2 * inverse * tValue * controlY + tValue * tValue * endY,
            seed: stableUnit(`${bridgeIndex}:${index}:dust`)
          };
        });
        bridgeLayer.selectAll(`.atlas-bridge-dust-${bridgeIndex}`)
          .data(dust)
          .join('circle')
          .attr('class', `atlas-bridge-dust atlas-bridge-dust-${bridgeIndex}`)
          .attr('cx', point => point.x)
          .attr('cy', point => point.y)
          .attr('r', point => 0.45 + point.seed * 0.7)
          .attr('fill', point => d3.interpolateRgb(bridgeColor, '#eee9df')(point.seed * 0.35))
          .attr('fill-opacity', point => 0.22 + point.seed * 0.34);
      });
    }

    // 6. Constellations, Secondary Chords, & Star Magnitude Hierarchy
    const clusterLayer = svg.append('g');
    const allScreenPoints = data.points.map(pt => ({ x: x(pt.layoutX), y: y(pt.layoutY) }));
    const labelPlacements = [];

    data.clusters.forEach(cluster => {
      if (!data.conceptPreview && cluster.layoutPoints.length >= 4) {
        const edgeKeys = new Set(cluster.edges.map(e => [e.source.id, e.target.id].sort().join(':')));
        const candidates = [];
        for (let i = 0; i < cluster.layoutPoints.length; i++) {
          for (let j = i + 1; j < cluster.layoutPoints.length; j++) {
            const a = cluster.layoutPoints[i];
            const b = cluster.layoutPoints[j];
            const key = [a.id, b.id].sort().join(':');
            if (edgeKeys.has(key)) continue;
            const d = Math.hypot(x(a.layoutX) - x(b.layoutX), y(a.layoutY) - y(b.layoutY));
            if (d > 26 && d < 165) candidates.push({ source: a, target: b, d });
          }
        }
        candidates.sort((a, b) => a.d - b.d);
        clusterLayer.append('g')
          .selectAll('line')
          .data(candidates.slice(0, Math.min(2, Math.floor(cluster.layoutPoints.length / 3))))
          .join('line')
          .attr('x1', edge => x(edge.source.layoutX))
          .attr('y1', edge => y(edge.source.layoutY))
          .attr('x2', edge => x(edge.target.layoutX))
          .attr('y2', edge => y(edge.target.layoutY))
          .attr('stroke', cluster.color)
          .attr('stroke-width', 0.55)
          .attr('stroke-opacity', 0.14)
          .attr('stroke-dasharray', '2,4');
      }

      clusterLayer.append('g')
        .selectAll('line')
        .data(cluster.edges)
        .join('line')
        .attr('x1', edge => x(edge.source.layoutX))
        .attr('y1', edge => y(edge.source.layoutY))
        .attr('x2', edge => x(edge.target.layoutX))
        .attr('y2', edge => y(edge.target.layoutY))
        .attr('stroke', edge => d3.interpolateRgb(
          cluster.color,
          '#f3eee5'
        )(stableUnit(`${edge.source.id}:${edge.target.id}:edge`) * 0.28))
        .attr('class', data.conceptPreview ? 'atlas-concept-edge' : null)
        .attr('stroke-width', edge => 0.7 + ((ideaDepthRatio(edge.source.idea) + ideaDepthRatio(edge.target.idea)) / 2) * 0.95)
        .attr('stroke-linecap', 'round')
        .attr('stroke-opacity', edge => 0.24 + ((ideaDepthRatio(edge.source.idea) + ideaDepthRatio(edge.target.idea)) / 2) * 0.4);

      const starRadius = point => 1.55 + Math.pow(ideaDepthRatio(point.idea), 0.88) * 3.55;
      const starColor = point => {
        const depth = ideaDepthRatio(point.idea);
        const color = d3.hsl(cluster.color);
        const variation = stableUnit(`${point.id}:tone`);
        color.h += (variation - 0.5) * 18;
        color.s = Math.max(0.08, Math.min(1, 0.14 + depth * 0.8 + (variation - 0.5) * 0.16));
        color.l = Math.max(0.38, Math.min(0.82, 0.44 + depth * 0.22 + variation * 0.08));
        const synthesis = point.idea.type === 'supernova'
          ? 0.78
          : Math.min(0.72, Math.pow(ideaSynthesisRatio(point.idea), 1.25) * 0.54
            + Math.max(0, variation - 0.82) * 0.65);
        return d3.interpolateRgb(color.formatHex(), '#f7f3eb')(synthesis);
      };
      const starOpacity = point => {
        const depth = ideaDepthRatio(point.idea);
        return Math.min(1, (cluster.isConstellation ? 0.55 : 0.4) + depth * 0.5 + (ideaRecency(point.idea) - 0.4) * 0.06);
      };

      let anchorStarId = null;
      let maxDepth = -1;
      cluster.layoutPoints.forEach(pt => {
        const d = ideaDepthRatio(pt.idea);
        if (d > maxDepth) {
          maxDepth = d;
          anchorStarId = pt.id;
        }
      });

      if (!data.conceptPreview) {
        const satellites = cluster.layoutPoints.flatMap(point => {
          const nodes = (point.idea.nodes || []).slice(-6).map((node, index) => ({
            key: node.id || `node-${index}`,
            text: node.text || ''
          }));
          const branches = (point.idea.card?.branches || []).slice(0, 3).map((text, index) => ({
            key: `branch-${index}`,
            text
          }));
          return [...nodes, ...branches].slice(0, 8).map((fragment, index) => {
            const angle = stableUnit(`${point.id}:${fragment.key}:angle`) * Math.PI * 2;
            const orbit = 8 + stableUnit(`${point.id}:${fragment.key}:orbit`) * (13 + index * 0.85);
            const tone = stableUnit(`${point.id}:${fragment.key}:tone`);
            return {
              point,
              fragment,
              x: x(point.layoutX) + Math.cos(angle) * orbit,
              y: y(point.layoutY) + Math.sin(angle) * orbit,
              radius: 0.42 + tone * 0.72,
              tone
            };
          });
        });
        clusterLayer.append('g')
          .attr('class', 'atlas-node-stars')
          .attr('pointer-events', 'none')
          .selectAll('circle')
          .data(satellites)
          .join('circle')
          .attr('cx', satellite => satellite.x)
          .attr('cy', satellite => satellite.y)
          .attr('r', satellite => satellite.radius)
          .attr('fill', satellite => d3.interpolateRgb(
            starColor(satellite.point),
            '#eee9df'
          )(0.08 + satellite.tone * 0.3))
          .attr('fill-opacity', satellite => 0.24 + ideaDepthRatio(satellite.point.idea) * 0.34 + satellite.tone * 0.16);
      }

      const flareLayer = clusterLayer.append('g').attr('class', 'atlas-star-flare').attr('pointer-events', 'none');
      cluster.layoutPoints.forEach(pt => {
        const depth = ideaDepthRatio(pt.idea);
        const px = x(pt.layoutX);
        const py = y(pt.layoutY);
        const r = starRadius(pt);
        const col = starColor(pt);
        const isAnchor = pt.id === anchorStarId || pt.idea.type === 'supernova';

        const isMain = pt.id === anchorStarId && cluster.isConstellation;
        if (depth >= 0.35 || isAnchor) {
          flareLayer.append('circle')
            .attr('cx', px).attr('cy', py)
            .attr('r', r + (isAnchor ? 6 : 4))
            .attr('fill', col)
            .attr('fill-opacity', isAnchor ? 0.12 : 0.07);
        }
        if (isMain && !data.conceptPreview) {
          const phase = stableUnit(`${pt.id}:breathe`);
          const aura = flareLayer.append('g')
            .attr('class', 'atlas-aura-breathe')
            .style('animation-duration', `${(6.5 + phase * 3).toFixed(2)}s`)
            .style('animation-delay', `${(-phase * 6).toFixed(2)}s`);
          aura.append('circle')
            .attr('cx', px).attr('cy', py)
            .attr('r', r + 16)
            .attr('fill', cluster.color)
            .attr('fill-opacity', 0.16)
            .attr('filter', 'url(#atlasAuraBlur)');
          aura.append('circle')
            .attr('cx', px).attr('cy', py)
            .attr('r', r + 7)
            .attr('fill', d3.interpolateRgb(cluster.color, '#fff4e2')(0.35))
            .attr('fill-opacity', 0.2)
            .attr('filter', 'url(#atlasAuraBlurSoft)');
        }
        if (isAnchor && !data.conceptPreview) {
          const arm = r + 8;
          flareLayer.append('circle')
            .attr('cx', px).attr('cy', py)
            .attr('r', r + 4.2)
            .attr('fill', 'none')
            .attr('stroke', col)
            .attr('stroke-opacity', 0.3)
            .attr('stroke-width', 0.6);
          flareLayer.append('path')
            .attr('d', `M${px - arm},${py} L${px + arm},${py} M${px},${py - arm} L${px},${py + arm}`)
            .attr('stroke', d3.interpolateRgb(col, '#fff7ea')(0.5))
            .attr('stroke-opacity', 0.42)
            .attr('stroke-width', 0.6)
            .attr('stroke-linecap', 'round');
        }
      });

      const points = clusterLayer.append('g')
        .selectAll('circle')
        .data(cluster.layoutPoints)
        .join('circle')
        .attr('class', point => `atlas-star depth-${Math.round(ideaDepthRatio(point.idea) * 4)}`)
        .attr('cx', point => x(point.layoutX))
        .attr('cy', point => y(point.layoutY))
        .attr('r', starRadius)
        .attr('fill', starColor)
        .attr('fill-opacity', starOpacity)
        .attr('filter', point => (ideaDepthRatio(point.idea) >= 0.5 || point.idea.type === 'supernova') ? 'url(#atlasStarGlow)' : null)
        .attr('stroke', point => point.idea.type === 'supernova'
          ? '#e6f6ff'
          : d3.interpolateRgb('#767879', cluster.color)(ideaDepthRatio(point.idea) * 0.62))
        .attr('stroke-width', point => point.idea.type === 'supernova' ? 1 : 0.3 + ideaDepthRatio(point.idea) * 0.45)
        .classed('atlas-concept-point', Boolean(data.conceptPreview))
        .attr('cursor', 'pointer')
        .on('mouseenter', (event, point) => showAtlasTooltip(event, point))
        .on('mousemove', (event, point) => showAtlasTooltip(event, point))
        .on('mouseleave', hideAtlasTooltip)
        .on('click', (_, point) => {
          if (!data.conceptPreview && !data.simulatedDemo) selectIdea(point.idea.id);
        });
      points.append('title').text(point => point.idea.name);

      clusterLayer.append('g')
        .selectAll('circle')
        .data(cluster.layoutPoints)
        .join('circle')
        .attr('class', 'atlas-star-hit')
        .attr('cx', point => x(point.layoutX))
        .attr('cy', point => y(point.layoutY))
        .attr('r', point => Math.max(9, starRadius(point) + 4))
        .attr('fill', 'transparent')
        .attr('pointer-events', 'all')
        .attr('cursor', 'pointer')
        .on('mouseenter', (event, point) => showAtlasTooltip(event, point))
        .on('mousemove', (event, point) => showAtlasTooltip(event, point))
        .on('mouseleave', hideAtlasTooltip)
        .on('click', (_, point) => {
          if (!data.conceptPreview && !data.simulatedDemo) selectIdea(point.idea.id);
        })
        .append('title')
        .text(point => point.idea.name);

      if (!cluster.isConstellation) return;
      const pointXs = cluster.layoutPoints.map(point => x(point.layoutX));
      const pointYs = cluster.layoutPoints.map(point => y(point.layoutY));
      const minY = Math.min(...pointYs);
      const maxY = Math.max(...pointYs);
      const avgX = Math.max(plot.left + 84, Math.min(plot.right - 84, x(cluster.centroid.x)));

      const candidates = [
        { x: avgX, y: Math.max(plot.top + 18, minY - 30) },
        { x: avgX, y: Math.min(plot.bottom - 26, maxY + 32) },
        { x: Math.max(plot.left + 84, Math.min(...pointXs) - 42), y: (minY + maxY) / 2 },
        { x: Math.min(plot.right - 84, Math.max(...pointXs) + 42), y: (minY + maxY) / 2 },
        { x: Math.max(plot.left + 84, avgX - 64), y: Math.max(plot.top + 18, minY - 26) },
        { x: Math.min(plot.right - 84, avgX + 64), y: Math.max(plot.top + 18, minY - 26) },
        { x: Math.max(plot.left + 84, avgX - 64), y: Math.min(plot.bottom - 26, maxY + 30) },
        { x: Math.min(plot.right - 84, avgX + 64), y: Math.min(plot.bottom - 26, maxY + 30) }
      ];

      const scoreCandidate = cand => {
        let penalty = 0;
        allScreenPoints.forEach(pt => {
          const dx = Math.abs(cand.x - pt.x);
          const dy = Math.abs((cand.y + 6) - pt.y);
          if (dx < 84 && dy < 24) penalty += (84 - dx) + (24 - dy) * 3;
        });
        labelPlacements.forEach(prev => {
          const dx = Math.abs(cand.x - prev.x);
          const dy = Math.abs(cand.y - prev.y);
          if (dx < 176 && dy < 44) penalty += 320;
        });
        (data.terraRegions || []).forEach(region => {
          const rx = Math.max(width > 620 ? 64 : 44, region.radius * semanticXRadius * 0.92);
          const ry = Math.max(width > 620 ? 50 : 36, region.radius * semanticYRadius * 0.92);
          const dx = Math.abs(cand.x - x(region.x));
          const dy = Math.abs((cand.y + 6) - y(region.y));
          if (dx < rx + 78 && dy < ry + 24) penalty += 460;
        });
        if (Math.abs(cand.y - centerY) < 26) penalty += 95;
        return penalty;
      };

      candidates.sort((a, b) => scoreCandidate(a) - scoreCandidate(b));
      const best = candidates[0];
      labelPlacements.push(best);

      const labelGroup = svg.append('g').attr('pointer-events', 'none');
      labelGroup.append('text')
        .attr('x', best.x)
        .attr('y', best.y)
        .attr('text-anchor', 'middle')
        .attr('fill', cluster.color)
        .attr('fill-opacity', 0.92)
        .attr('font-family', 'Georgia, Noto Serif SC, serif')
        .attr('font-size', cluster.points.length > 3 ? 15.5 : 13.5)
        .attr('font-style', 'italic')
        .text(cluster.name);

      labelGroup.append('text')
        .attr('x', best.x)
        .attr('y', best.y + 16)
        .attr('text-anchor', 'middle')
        .attr('fill', 'rgba(246,245,243,.38)')
        .attr('font-family', 'Space Mono, monospace')
        .attr('font-size', 8.5)
        .attr('letter-spacing', '.13em')
        .text(`${cluster.points.length} STARS · SINCE ${monthLabel(cluster.firstTimestamp)}`);
    });

    // 7. Annual Scroll Timeline Ribbon (JAN — DEC) & Span Stamp
    if (!data.conceptPreview && width > 640) {
      const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
      const monthCounts = new Array(12).fill(0);
      data.points.forEach(pt => {
        const d = new Date(Number(pt.idea.createdAt || pt.idea.updatedAt || Date.now()));
        if (!Number.isNaN(d.getTime())) monthCounts[d.getMonth()] += 1;
      });
      const maxMonthCount = Math.max(1, ...monthCounts);
      const ribbonWidth = Math.min(460, Math.max(260, (plot.right - plot.left) * 0.52));
      const ribbonStart = centerX - ribbonWidth / 2;
      const ribbonY = height - 26;
      const ribbon = svg.append('g').attr('class', 'atlas-year-ribbon').attr('pointer-events', 'none');

      ribbon.append('line')
        .attr('x1', ribbonStart)
        .attr('x2', ribbonStart + ribbonWidth)
        .attr('y1', ribbonY)
        .attr('y2', ribbonY)
        .attr('stroke', 'rgba(238,231,218,.11)')
        .attr('stroke-width', 0.8);

      months.forEach((label, mIdx) => {
        const mx = ribbonStart + (mIdx / 11) * ribbonWidth;
        const count = monthCounts[mIdx];
        const intensity = count / maxMonthCount;
        const tickH = count > 0 ? 3 + Math.pow(intensity, 1.35) * 16 : 2;
        ribbon.append('line')
          .attr('x1', mx).attr('x2', mx)
          .attr('y1', ribbonY - tickH)
          .attr('y2', ribbonY)
          .attr('stroke', count > 0 ? `rgba(244,196,134,${(0.35 + intensity * 0.55).toFixed(2)})` : 'rgba(238,231,218,.14)')
          .attr('stroke-width', count > 0 ? 1.3 : 0.75)
          .attr('stroke-linecap', 'round');
        if (count > 0) {
          ribbon.append('circle')
            .attr('cx', mx)
            .attr('cy', ribbonY - tickH - 2.5)
            .attr('r', 1.1 + intensity * 0.9)
            .attr('fill', '#f4c486')
            .attr('fill-opacity', 0.45 + intensity * 0.45);
        }
        if (mIdx % 2 === 0 || mIdx === 11) {
          ribbon.append('text')
            .attr('x', mx)
            .attr('y', ribbonY + 11)
            .attr('text-anchor', 'middle')
            .attr('fill', count > 0 ? 'rgba(246,245,243,.38)' : 'rgba(246,245,243,.18)')
            .attr('font-family', 'Space Mono, monospace')
            .attr('font-size', 7.5)
            .attr('letter-spacing', '.1em')
            .text(label);
        }
      });

      const quadrants = new Set(data.points.map(pt => `${pt.x >= 0 ? 'E' : 'W'}${pt.y >= 0 ? 'N' : 'S'}`));
      const stampX = width - reservePanel - 32;
      if (stampX > ribbonStart + ribbonWidth + 90) {
        svg.append('text')
          .attr('x', stampX)
          .attr('y', ribbonY + 4)
          .attr('text-anchor', 'end')
          .attr('fill', 'rgba(246,245,243,.28)')
          .attr('font-family', 'Space Mono, monospace')
          .attr('font-size', 8.5)
          .attr('letter-spacing', '.12em')
          .attr('pointer-events', 'none')
          .text(t(`已覆 ${quadrants.size}/4 象限 · ${new Date().getFullYear()}`, `SPAN ${quadrants.size}/4 QUADRANTS · ${new Date().getFullYear()}`));
      }
    }
  }

  function renderExpedition(region) {
    const panel = document.getElementById('atlasExpedition');
    if (!panel || !region) {
      panel?.classList.remove('open');
      panel?.setAttribute('aria-hidden', 'true');
      return;
    }
    document.getElementById('atlasExpeditionName').textContent = region.name;
    document.getElementById('atlasExpeditionDescription').textContent = currentLanguage === 'en'
      ? `You charted ${atlasData.clusters.length} directions this year, but never once turned toward this one.`
      : `你今年探了 ${atlasData.clusters.length} 个方向，却从没转向这里。`;
    document.getElementById('atlasExpeditionQuestion').textContent = `“${region.starter}”`;
    document.getElementById('atlasExpeditionAlternative1').textContent = `· ${region.alternatives?.[0] || ''}`;
    document.getElementById('atlasExpeditionAlternative2').textContent = `· ${region.alternatives?.[1] || ''}`;
    panel.classList.add('open');
    panel.setAttribute('aria-hidden', 'false');
  }

  function selectTerra(id) {
    if (!atlasData) return;
    selectedTerraId = id;
    const region = atlasData.terraRegions.find(candidate => candidate.id === id);
    renderAtlasSvg(atlasData);
    renderExpedition(region);
  }

  function closeExpedition() {
    selectedTerraId = null;
    document.getElementById('atlasExpedition')?.classList.remove('open');
    document.getElementById('atlasExpedition')?.setAttribute('aria-hidden', 'true');
    if (atlasData && isActive()) renderAtlasSvg(atlasData);
  }

  function refreshLanguage() {
    const titleEl = document.querySelector('#atlasView .atlas-heading-title');
    if (titleEl) {
      titleEl.textContent = currentLanguage === 'en'
        ? "Put the year's thoughts back where they belong"
        : '把这一年的念头，放回它们真正的位置';
    }
    ensureDemoToggle();
    if (atlasDemoActive) atlasData = buildSimulatedYearAtlasData();
    if (atlasData && isActive()) {
      updateAtlasMeta(atlasData);
      renderAtlasSvg(atlasData);
      renderExpedition(atlasData.terraRegions.find(region => region.id === selectedTerraId));
    }
  }

  function updateAtlasMeta(data) {
    const titleEl = document.querySelector('#atlasView .atlas-heading-title');
    if (titleEl) {
      titleEl.textContent = currentLanguage === 'en'
        ? "Put the year's thoughts back where they belong"
        : '把这一年的念头，放回它们真正的位置';
    }
    const meta = document.getElementById('atlasHeadingMeta');
    const subtitle = document.getElementById('universeSubtitle');
    const constellationCount = data.clusters.filter(cluster => cluster.isConstellation).length;
    const text = data.conceptPreview
      ? (currentLanguage === 'en'
          ? `${data.points.length} BORROWED STARS · CONCEPT MAP`
          : `${data.points.length} 颗借来的星 · 概念测绘`)
      : currentLanguage === 'en'
      ? `${data.points.length} IDEAS · ${constellationCount} CONSTELLATIONS · ${data.terraRegions.length} UNCHARTED`
      : `${data.points.length} 个点子 · ${constellationCount} 个星座 · ${data.terraRegions.length} 片未知区域`;
    if (meta) {
      const depthLegend = currentLanguage === 'en'
        ? ' \u00b7 BRIGHTNESS = DEPTH \u00b7 PALE = CONNECTED \u00b7 HUE = SELF / WORLD'
        : ' \u00b7 \u660e\u5ea6 = \u6df1\u5ea6 \u00b7 \u504f\u767d = \u8fde\u63a5 \u00b7 \u51b7\u6696 = \u5185\u5916';
      meta.textContent = data.conceptPreview ? text : `${text}${depthLegend}`;
    }
    if (subtitle) subtitle.textContent = t('固定语义坐标 · 内外 × 吸收产出', 'Fixed semantic axes · inward/outward × absorb/output');
  }

  async function renderAtlas(force = false) {
    updateModeChrome();
    if (!isActive()) return;
    if (atlasDemoActive) {
      atlasData = buildSimulatedYearAtlasData();
      setAtlasLoading('', false);
      updateAtlasMeta(atlasData);
      renderAtlasSvg(atlasData);
      renderExpedition(atlasData.terraRegions.find(region => region.id === selectedTerraId));
      return atlasData;
    }
    if (atlasGuideActive) {
      atlasData = buildConceptAtlasData(atlasGuidePhase || 1);
      setAtlasLoading('', false);
      updateAtlasMeta(atlasData);
      renderAtlasSvg(atlasData);
      renderExpedition(atlasData.terraRegions.find(region => region.id === selectedTerraId));
      return atlasData;
    }
    if (atlasData && !force) {
      setAtlasLoading('', false);
      updateAtlasMeta(atlasData);
      renderAtlasSvg(atlasData);
      const selected = atlasData.terraRegions.find(region => region.id === selectedTerraId);
      renderExpedition(selected);
      return;
    }
    if (atlasJob) return atlasJob;
    atlasJob = buildAtlasData()
      .then(data => {
        atlasData = data;
        if (selectedTerraId && !data.terraRegions.some(region => region.id === selectedTerraId)) selectedTerraId = null;
        setAtlasLoading('', false);
        updateAtlasMeta(data);
        if (isActive()) {
          renderAtlasSvg(data);
          renderExpedition(data.terraRegions.find(region => region.id === selectedTerraId));
        }
        return data;
      })
      .catch(error => {
        console.error('Atlas rendering failed:', error);
        setAtlasLoading(t(`图谱测绘失败：${error.message}`, `Atlas mapping failed: ${error.message}`), true);
      })
      .finally(() => {
        atlasJob = null;
      });
    return atlasJob;
  }

  function invalidate() {
    atlasData = null;
    semanticContext = null;
    window.DrawerWorldWindow?.invalidate();
  }

  function getMode() {
    return atlasMode;
  }

  updateModeChrome();
  const wrap = document.getElementById('atlasCanvasWrap');
  if (wrap && typeof ResizeObserver !== 'undefined') {
    atlasResizeObserver = new ResizeObserver(() => {
      if (atlasData && isActive()) renderAtlasSvg(atlasData);
    });
    atlasResizeObserver.observe(wrap);
  }

  root.DrawerAtlasView = {
    activate,
    closeExpedition,
    finishGuide,
    getSemanticContext,
    getMode,
    goToGuidePhase,
    refreshLanguage,
    setDemo,
    toggleDemo,
    invalidate,
    isActive,
    render: renderAtlas,
    switchMode
  };
})(window);
