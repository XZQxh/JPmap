(function (root) {
  'use strict';
  const META_KEY = 'jpmap-cloud-state-v1';
  const BACKUP_LIMIT = 10;
  const clone = value => JSON.parse(JSON.stringify(value));
  const tripData = root.JP_TRIP_DATA || (typeof require === 'function' ? require('./trip-data.js') : null);
  const MCP_PROVIDERS = {
    ChatGPT: { label: 'ChatGPT', color: '#111827', soft: '#f2f3f5', src: 'assets/ai-chatgpt.svg' },
    Claude: { label: 'Claude', color: '#d97757', soft: '#fbefe9', src: 'assets/ai-claude.svg' },
    Gemini: { label: 'Gemini', color: '#3186ff', soft: '#ebf2fe', src: 'assets/ai-gemini.svg' },
    DeepSeek: { label: 'DeepSeek', color: '#4d6bfe', soft: '#edf0ff', src: 'assets/ai-deepseek.svg' },
    other: {
      label: '其他', color: 'var(--green)', soft: 'var(--green-soft)',
      icon: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/><path d="M20 3v4"/><path d="M22 5h-4"/><path d="M4 17v2"/><path d="M5 18H3"/></svg>'
    }
  };

  function detectMcpProvider(label) {
    if (/chatgpt|openai|\bgpt\b/i.test(label)) return 'ChatGPT';
    if (/claude|anthropic/i.test(label)) return 'Claude';
    if (/gemini|google/i.test(label)) return 'Gemini';
    if (/deepseek|\bdsh\b/i.test(label)) return 'DeepSeek';
    return 'other';
  }

  function formatMcpLabel(provider, note) {
    const cleanNote = String(note || '').trim();
    if (provider === 'other' || !Object.hasOwn(MCP_PROVIDERS, provider)) {
      return (cleanNote || '其他 AI 助理').slice(0, 60);
    }
    return (cleanNote ? `${provider} / ${cleanNote}` : provider).slice(0, 60);
  }

  function renderProviderIcon(el, providerKey) {
    if (!el) return;
    const meta = Object.hasOwn(MCP_PROVIDERS, providerKey) ? MCP_PROVIDERS[providerKey] : MCP_PROVIDERS.other;
    if (meta.src) {
      const img = el.ownerDocument.createElement('img');
      img.className = 'mcp-provider-img';
      img.src = meta.src;
      img.alt = '';
      img.setAttribute('aria-hidden', 'true');
      el.replaceChildren(img);
    } else {
      el.innerHTML = meta.icon;
    }
    el.style.setProperty('--provider-color', meta.color);
    el.style.setProperty('--provider-soft', meta.soft);
  }

  function validate(payload) {
    if (!payload || !Array.isArray(payload.places) || !Array.isArray(payload.flights) || !Array.isArray(payload.works)) throw new Error('行程数据不完整，请保留备份后重试');
    for (const p of payload.places) {
      if (!p || typeof p.id !== 'string' || typeof p.name !== 'string' || !Number.isFinite(p.lat) || !Number.isFinite(p.lng) || Math.abs(p.lat) > 90 || Math.abs(p.lng) > 180) throw new Error('行程包含无效地点');
      if (!['stay', 'food', 'sight', 'anime', 'shop', 'maimai', 'flight'].includes(p.category)) throw new Error('行程包含不支持的地点类别');
    }
    if (payload.flights.some(f => !f || typeof f.id !== 'string')) throw new Error('航班数据不完整');
    if (payload.works.length > 20 || payload.works.some(w => !w || !Number.isSafeInteger(Number(w.id)) || Number(w.id) <= 0 || typeof w.name !== 'string')) throw new Error('关注作品数据不完整');
    if (Object.hasOwn(payload, 'trip')) tripData.days(payload.trip);
    // PostgreSQL jsonb::text includes a space after each structural comma and colon.
    const json = JSON.stringify(payload);
    let spaces = 0, quoted = false;
    for (let i = 0; i < json.length; i++) {
      if (quoted && json[i] === '\\') i++;
      else if (json[i] === '"') quoted = !quoted;
      else if (!quoted && (json[i] === ',' || json[i] === ':')) spaces++;
    }
    if (new TextEncoder().encode(json).byteLength + spaces > 2000000) throw new Error('行程过大，请先导出备份');
    return payload;
  }
  function summarizePayload(payload, meta) {
    let dateRange = '';
    try {
      const trip = payload?.trip;
      if (tripData.days(trip).length) dateRange = `${trip.startDate} — ${trip.endDate}`;
    } catch (_) { /* A malformed date should not hide the remaining counts. */ }
    const count = rows => Array.isArray(rows) ? rows.length : 0;
    return { dateRange, places: count(payload?.places), flights: count(payload?.flights), works: count(payload?.works),
      version: Number.isSafeInteger(meta?.version) ? meta.version : 0,
      updatedAt: typeof meta?.updatedAt === 'string' ? meta.updatedAt : '' };
  }
  function createController({ transport, storage, getSnapshot, applySnapshot, onState = () => {}, scope = 'test', emptySnapshot = () => ({ places: [], flights: [], works: [], trip: null, accommodationRevision: 3 }) }) {
    const metaKey = `${META_KEY}:${scope}`;
    let meta;
    try { meta = JSON.parse(storage.getItem(metaKey)); } catch (_) {}
    if (!meta || !Number.isSafeInteger(meta.version) || typeof meta.owner !== 'string') meta = { owner: '', version: 0, dirty: false };
    const ownerKey = metaKey + ':active-owner', legacyKey = metaKey + ':legacy-owner';
    function readOwner(key) {
      try { return storage.getItem(key) ?? meta.owner; }
      catch (_) { return meta.owner; }
    }
    let activeOwner = readOwner(ownerKey);
    const legacyOwner = readOwner(legacyKey);
    let owner = '', ready = false, conflict = false, busy = false, generation = 0, epoch = 0, timer;
    let conflictSummary = null;
    let status = { conflictSummary, text: '未登录 · 仅保存在本机', signedIn: false, choose: false, busy: false };
    const workspaceKey = id => `${metaKey}:workspace:${id || 'guest'}`;
    const backupPrefix = () => `${metaKey}:backup:${activeOwner || 'guest'}:`;
    const failedWrites = new Set();
    let message = status.text;
    function emit(text) {
      message = text;
      const warning = '本机存储空间不足或不可用，请先导出行程并清理空间';
      const locked = Boolean(activeOwner && !owner);
      const saving = text.includes('保存在本机') || text.startsWith('已保存本机');
      const display = failedWrites.size ? (saving ? warning : text + ' · ' + warning) : text;
      status = { text: display, signedIn: !!owner, choose: conflict, conflictSummary, busy, locked };
      onState(status);
    }
    function reportConflict(row, text) {
      conflict = true;
      conflictSummary = {
        local: summarizePayload(getSnapshot(), meta),
        remote: row ? summarizePayload(row.payload, { version: Number(row.version), updatedAt: row.updated_at }) : null
      };
      emit(text);
    }
    function backupKeys() {
      const prefix = backupPrefix(), keys = [];
      for (let i = 0; i < storage.length; i++) {
        const key = storage.key(i);
        if (key?.startsWith(prefix)) keys.push(key);
      }
      const timestamp = key => Number(key.slice(prefix.length).split('-')[0]);
      return keys.sort((a, b) => timestamp(a) - timestamp(b));
    }
    function write(key, value, kind = key, protectedKeys = null) {
      try {
        try { storage.setItem(key, value); }
        catch (error) {
          if (error.name !== 'QuotaExceededError' && error.code !== 22) throw error;
          const oldest = backupKeys().find(item => !protectedKeys?.has(item));
          if (oldest) storage.removeItem(oldest);
          storage.setItem(key, value);
        }
        failedWrites.delete(kind);
        return true;
      } catch (_) { failedWrites.add(kind); return false; }
    }
    function stash() { return write(workspaceKey(activeOwner), JSON.stringify({ payload: getSnapshot(), meta })); }
    function persist() {
      if (failedWrites.has(legacyKey)) write(legacyKey, legacyOwner);
      write(metaKey, JSON.stringify(meta));
      stash();
    }
    function backup(payload = getSnapshot(), protectedKeys = null) {
      const key = backupPrefix() + Date.now() + '-' + Math.random().toString(36).slice(2, 10);
      if (write(key, JSON.stringify(payload), 'backup', protectedKeys)) {
        try {
          const older = backupKeys().filter(item => item !== key && !protectedKeys?.has(item));
          for (const item of older.slice(0, 1 - BACKUP_LIMIT)) storage.removeItem(item);
          return key;
        } catch (_) { failedWrites.add('backup'); }
      }
      emit(message);
      return null;
    }
    if (!write(legacyKey, legacyOwner)) emit(message);
    function switchWorkspace(id) {
      if (activeOwner === id) return;
      if (!stash()) throw new Error('无法保存当前账号的行程，请先导出并清理本机空间');
      backup();
      let cached;
      try { cached = JSON.parse(storage.getItem(workspaceKey(id))); } catch (_) {}
      const payload = cached?.payload ? validate(cached.payload) : emptySnapshot();
      // Never replace the visible cache if we cannot record which account owns it.
      if (failedWrites.has(legacyKey) && !write(legacyKey, legacyOwner)) throw new Error('无法保存原备份的归属');
      if (!write(ownerKey, id)) throw new Error('无法保存账号信息');
      try { applySnapshot(clone(payload), { switchingAccount: true }); }
      catch (error) {
        write(ownerKey, activeOwner);
        if (error.name === 'QuotaExceededError') throw new Error('本机存储空间不足，请先清理空间');
        throw error;
      }
      activeOwner = id;
      meta = cached?.meta && cached.meta.owner === id ? cached.meta : { owner: id, version: 0, dirty: false };
      generation++; persist();
    }
    function changed() {
      generation++; meta.dirty = true; meta.updatedAt = new Date().toISOString(); persist();
      if (conflictSummary) conflictSummary = { ...conflictSummary, local: summarizePayload(getSnapshot(), meta) };
      if (!owner) { emit('未登录 · 修改已保存在本机'); return; }
      emit(conflict ? '请选择要保留的行程' : '已保存本机 · 等待同步');
      clearTimeout(timer); if (ready && !conflict) timer = setTimeout(() => sync(), 900);
    }
    async function sync() {
      if (!owner || !ready || conflict || busy) return;
      busy = true; const requestEpoch = epoch;
      try {
        emit('正在同步');
        if (meta.dirty) {
          const before = generation, payload = clone(validate(getSnapshot()));
          const row = await transport.save(payload, meta.version);
          if (epoch !== requestEpoch) return;
          if (!row) {
            // A rejected versioned write returns no row. Read the competing version for comparison.
            const remote = await transport.load();
            if (epoch !== requestEpoch) return;
            return reportConflict(remote, '其他设备已更新，请选择要保留的行程');
          }
          if (before === generation && row.updated_at) meta.updatedAt = row.updated_at;
          meta.version = Number(row.version); meta.dirty = before !== generation; persist();
        } else {
          const before = generation, row = await transport.load();
          if (epoch !== requestEpoch) return;
          if (!row) return reportConflict(row, '云端没有行程，请选择上传本机行程');
          if (Number(row.version) !== meta.version) {
            if (before !== generation || meta.dirty) return reportConflict(row, '两台设备都有修改，请选择要保留的行程');
            validate(row.payload); if (!backup()) { emit('备份失败，同步已暂停，请清理空间后重试'); return; } applySnapshot(clone(row.payload));
            meta.version = Number(row.version); meta.updatedAt = row.updated_at; meta.dirty = false; persist();
          }
        }
        conflictSummary = null;
        emit(meta.dirty ? '已保存本机 · 等待同步' : '已同步');
      } catch (error) { if (epoch === requestEpoch) emit(`同步未完成：${error.message}。本机行程仍保留`); }
      finally {
        if (epoch === requestEpoch) {
          busy = false; emit(message);
          if (owner && ready && !conflict && meta.dirty && message === '已保存本机 · 等待同步') {
            clearTimeout(timer); timer = setTimeout(() => sync(), 900);
          }
        }
      }
    }
    async function connect(userId) {
      if (!userId || typeof userId !== 'string') throw new Error('没有有效的登录账号');
      if (owner === userId && (ready || busy)) return sync();
      clearTimeout(timer); epoch++; busy = false;
      owner = ''; ready = false; conflict = false; conflictSummary = null;
      try { switchWorkspace(userId); }
      catch (error) { emit('切换账号失败：' + error.message); return; }
      owner = userId;
      const requestEpoch = epoch; busy = true; emit('正在读取云端行程');
      try {
        const before = generation, row = await transport.load();
        if (epoch !== requestEpoch) return;
        if (before !== generation || (row && Number(row.version) !== meta.version && meta.dirty) || (!row && meta.version > 0)) {
          ready = true; return reportConflict(row, '存在不同版本，请选择要保留的行程');
        }
        if (row && (!meta.dirty || Number(row.version) !== meta.version)) {
          validate(row.payload); if (!backup()) { emit('备份失败，同步已暂停，请清理空间后重试'); return; } applySnapshot(clone(row.payload));
          meta = { owner, version: Number(row.version), updatedAt: row.updated_at, dirty: false }; persist();
        } else if (!row) { meta = { owner, version: 0, dirty: true }; persist(); }
        ready = true;
      } catch (error) { if (epoch === requestEpoch) emit(`连接未完成：${error.message}`); return; }
      finally { if (epoch === requestEpoch) { busy = false; emit(message); } }
      if (epoch === requestEpoch) return sync();
    }
    async function chooseCloud() {
      if (!owner || busy) return;
      busy = true; const requestEpoch = epoch, before = generation;
      try {
        emit('正在读取云端行程'); const row = await transport.load();
        if (epoch !== requestEpoch) return;
        if (!row) throw new Error('云端暂无行程，请先上传');
        if (before !== generation) throw new Error('读取期间本机有新修改，请重新选择');
        validate(row.payload); if (!backup()) { emit('备份失败，未替换本机行程，请清理空间后重试'); return; } applySnapshot(clone(row.payload));
        meta = { owner, version: Number(row.version), updatedAt: row.updated_at, dirty: false }; persist();
        ready = true; conflict = false; conflictSummary = null; emit('已同步');
      } catch (error) { if (epoch === requestEpoch) emit(`读取未完成：${error.message}`); }
      finally { if (epoch === requestEpoch) { busy = false; emit(message); } }
    }
    async function chooseLocal() {
      if (!owner || busy) return;
      busy = true; const requestEpoch = epoch;
      try {
        emit('正在检查云端版本'); const row = await transport.load();
        if (epoch !== requestEpoch) return;
        const protectedKeys = new Set();
        if (row) {
          validate(row.payload);
          const remoteBackup = backup(row.payload);
          if (!remoteBackup) { emit('备份失败，已取消上传，请清理空间后重试'); return; }
          protectedKeys.add(remoteBackup);
        }
        const localBackup = backup(getSnapshot(), protectedKeys);
        if (!localBackup || (row && [...protectedKeys].some(key => storage.getItem(key) === null))) {
          emit('备份失败，已取消上传，请清理空间后重试'); return;
        }
        meta = { owner, version: Number(row?.version || 0), updatedAt: meta.updatedAt, dirty: true }; persist();
        ready = true; conflict = false; conflictSummary = null;
      } catch (error) { if (epoch === requestEpoch) emit(`上传未完成：${error.message}`); return; }
      finally { if (epoch === requestEpoch) { busy = false; emit(message); } }
      if (epoch === requestEpoch) return sync();
    }
    function disconnect() {
      clearTimeout(timer); epoch++; owner = ''; ready = false; conflict = false; conflictSummary = null; busy = false;
      try { switchWorkspace(''); }
      catch (error) { emit('切换本机行程失败：' + error.message); return; }
      emit('未登录 · 仅保存在本机');
    }
    // The visible browser cache is a workspace, not proof of an authenticated session.
    if (activeOwner) disconnect();
    return { changed, connect, sync, chooseCloud, chooseLocal, disconnect, backup,
      backupPrefixes: () => activeOwner && !owner ? [] : [backupPrefix(), ...(activeOwner === legacyOwner ? ['jpmap-backup-'] : [])],
      state: () => ({ ...status }) };
  }
  async function loadSdk(config) {
    if (root.supabase) return root.supabase;
    await new Promise((resolve, reject) => {
      const script = document.createElement('script'); script.src = config.sdkUrl;
      script.onload = resolve; script.onerror = () => { script.remove(); reject(new Error('登录组件未能加载，请刷新网页')); };
      document.head.append(script);
    });
    return root.supabase;
  }
  function mount({ getSnapshot, applySnapshot }) {
    const button = document.getElementById('cloudBtn'), dialog = document.getElementById('cloudDialog');
    const message = document.getElementById('cloudStatus'), form = document.getElementById('cloudLoginForm');
    const config = root.JP_SUPABASE_CONFIG;
    let app, auth, db, initialization, authMode = 'login';
    function setAuthMode(mode) {
      authMode = mode;
      const signup = mode === 'signup';
      document.getElementById('cloudPasswordConfirmField').hidden = !signup;
      form.elements.passwordConfirm.required = signup;
      form.elements.password.minLength = signup ? 8 : 1;
      form.elements.password.autocomplete = signup ? 'new-password' : 'current-password';
      document.getElementById('cloudAuthSubmit').textContent = signup ? '创建账号' : '登录';
      document.getElementById('cloudAuthHint').hidden = !signup;
      document.getElementById('cloudAuthHint').textContent = signup ? '使用自己的邮箱，密码至少 8 位。每个账号的行程独立保存。' : '';
      for (const [id, selected] of [['cloudLoginTab', !signup], ['cloudSignupTab', signup]]) {
        document.getElementById(id).setAttribute('aria-selected', String(selected));
      }
    }
    document.getElementById('cloudLoginTab').addEventListener('click', () => setAuthMode('login'));
    document.getElementById('cloudSignupTab').addEventListener('click', () => setAuthMode('signup'));
    function showComparison(summary) {
      const diff = document.getElementById('cloudDiff');
      if (!diff) return;
      diff.hidden = !summary;
      diff.replaceChildren();
      if (!summary) return;
      for (const [title, item] of [['本机行程', summary.local], ['云端行程', summary.remote]]) {
        const card = document.createElement('section');
        function line(tag, text) {
          const node = document.createElement(tag);
          node.textContent = text;
          card.append(node);
        }
        line('strong', title);
        if (item) {
          line('span', item.dateRange || '日期未设置');
          line('span', `地点 ${item.places} · 航班 ${item.flights} · 关注作品 ${item.works}`);
          line('small', `版本 ${item.version}`);
          const time = Date.parse(item.updatedAt);
          line('small', Number.isFinite(time) ? '更新于 ' + new Date(time).toLocaleString('zh-CN') : '更新时间未知');
        } else line('span', '云端暂无行程');
        diff.append(card);
      }
    }
    function show(state) {
      // A failed logout must not expose the previous owner's cache or export action.
      const privacy = document.getElementById('workspaceWarning');
      privacy.hidden = !state.locked;
      document.querySelector('main.app').inert = state.locked;
      if (state.locked) {
        document.querySelectorAll('dialog[open]').forEach(node => node.close());
        privacy.textContent = '已隐藏上一个账号的行程。请腾出浏览器存储空间后刷新页面。' + state.text;
      }
      message.textContent = state.text;
      const failed = /失败|未完成|不足|不可用/.test(state.text);
      const synced = state.text === '已同步';
      const label = failed ? '同步失败' : !state.signedIn ? '登录' : synced ? '已同步' : '未同步';
      document.getElementById('cloudLabel').textContent = label;
      const icon = { '已同步': '#icon-cloud-check', '未同步': '#icon-cloud-upload', '同步失败': '#icon-cloud-alert' };
      button.querySelector('use')?.setAttribute('href', icon[label] || '#icon-cloud');
      button.setAttribute('data-status', label);
      button.setAttribute('aria-label', state.text);
      button.title = state.text;
      form.hidden = state.signedIn;
      document.getElementById('cloudAuthTabs').hidden = state.signedIn;
      document.getElementById('cloudAccountLabel').hidden = !state.signedIn;
      document.getElementById('cloudSignedIn').hidden = !state.signedIn;
      document.getElementById('cloudChoices').hidden = !state.choose;
      showComparison(state.conflictSummary);
      for (const el of dialog.querySelectorAll('[data-cloud-action]')) el.disabled = state.busy;
      if (controller) listBackups();
    }
    async function rpc(name, args) {
      const session = await auth.getSession();
      if (session.error) throw session.error;
      if (!session.data?.session) throw new Error('登录已过期，请重新登录');
      const result = await db.rpc(name, args);
      if (result.error) throw new Error(result.error.message || '数据库访问失败');
      const row = Array.isArray(result.data) ? result.data[0] : result.data;
      return row || null;
    }
    let controller;
    controller = createController({ storage: localStorage, getSnapshot, applySnapshot, onState: show, scope: config?.url || 'supabase-unconfigured',
      transport: { load: () => rpc('jpmap_load', {}), save: (payload, version) => rpc('jpmap_save', { p_payload: payload, p_expected_version: version }) } });
    root.JP_SYNC_CHANGE = () => controller.changed();
    show(controller.state());
    async function restore() {
      const result = await auth.getSession();
      if (result.error) throw result.error;
      const id = result.data?.user?.id || result.data?.session?.user?.id || result.data?.session?.sub;
      document.getElementById('cloudAccountLabel').textContent = result.data?.session?.user?.email || '';
      if (result.data?.session && id) await controller.connect(id);
      else controller.disconnect();
    }
    async function initialize() {
      if (initialization) return initialization;
      initialization = (async () => {
        if (!config?.url || !config?.publishableKey) throw new Error('Supabase 项目尚未配置；行程仍保存在本机');
        if (new URL(config.url).protocol !== 'https:') throw new Error('Supabase 项目地址必须使用 HTTPS');
        if (!config.publishableKey.startsWith('sb_publishable_')) {
          let claims;
          try { claims = JSON.parse(atob(config.publishableKey.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))); } catch (_) {}
          if (claims?.role !== 'anon') throw new Error('浏览器只能使用 Publishable key 或 anon key');
        }
        const sdk = await loadSdk(config);
        app = sdk.createClient(config.url, config.publishableKey, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'implicit' } });
        auth = app.auth;
        db = app;
        auth.onAuthStateChange((event) => {
          if (event === 'SIGNED_OUT') controller.disconnect();
          else if (event === 'SIGNED_IN') setTimeout(() => restore().catch(error => { message.textContent = error.message; }), 0);
        });
        await restore();
        return controller;
      })();
      try { return await initialization; } catch (error) { initialization = null; throw error; }
    }
    async function action(callback) {
      try { const client = await initialize(); await callback(client); }
      catch (error) { message.textContent = error.message; }
    }
    function listBackups() {
      const select = document.getElementById('cloudBackupSelect'); select.replaceChildren();
      const keys = Object.keys(localStorage).filter(key => controller.backupPrefixes().some(prefix => key.startsWith(prefix))).sort().reverse();
      for (const key of keys) {
        const option = document.createElement('option'); option.value = key;
        option.textContent = new Date(Number(key.startsWith('jpmap-backup-') ? key.split('-')[2] : key.split(':').pop().split('-')[0])).toLocaleString('zh-CN'); select.append(option);
      }
      document.getElementById('cloudRestoreBtn').disabled = !keys.length;
      document.getElementById('cloudBackups').hidden = !keys.length;
    }
    button.addEventListener('click', () => { listBackups(); dialog.showModal(); action(() => {}); });
    document.getElementById('closeCloudBtn').addEventListener('click', () => dialog.close());
    form.addEventListener('submit', event => {
      event.preventDefault();
      const account = form.elements.account.value.trim(), password = form.elements.password.value;
      const signup = authMode === 'signup';
      if (signup && password !== form.elements.passwordConfirm.value) { message.textContent = '两次输入的密码不一致'; return; }
      form.querySelector('button').disabled = true;
      action(async () => {
        const result = signup ? await auth.signUp({ email: account, password, options: { emailRedirectTo: config.redirectUrl || 'https://xzqxh.github.io/JPmap/' } }) : await auth.signInWithPassword({ email: account, password });
        if (result.error) {
          const hints = { user_already_exists: '这个邮箱已注册，请切换到登录', email_exists: '这个邮箱已注册，请切换到登录', signup_disabled: '暂未开放注册，请联系管理员', email_address_not_authorized: '暂时无法发送验证邮件，请联系管理员', email_not_confirmed: '邮箱尚未验证，请先完成邮箱验证', invalid_credentials: '邮箱或密码不正确' };
          throw new Error(hints[result.error.code] || result.error.message);
        }
        form.elements.password.value = '';
        form.elements.passwordConfirm.value = '';
        if (signup && !result.data?.session) {
          setAuthMode('login'); message.textContent = '注册申请已提交，请检查邮箱并完成验证后登录。'; return;
        }
        await restore();
      }).finally(() => { form.querySelector('button').disabled = false; });
    });
    document.getElementById('cloudRefreshBtn').addEventListener('click', () => action(() => restore()));
    document.getElementById('cloudLogoutBtn').addEventListener('click', () => action(async client => {
      const result = await auth.signOut(); if (result.error) throw result.error; client.disconnect();
    }));
    document.getElementById('cloudUseRemoteBtn').addEventListener('click', () => {
      if (confirm('使用云端行程替换当前设备的内容？替换前会在本机保存一份备份。')) action(client => client.chooseCloud());
    });
    document.getElementById('cloudUseLocalBtn').addEventListener('click', () => {
      if (confirm('上传当前设备的行程，并替换该账号云端的行程？原云端内容会先备份到本机。')) action(client => client.chooseLocal());
    });
    document.getElementById('cloudExportBtn').addEventListener('click', () => {
      const blob = new Blob([JSON.stringify({ format: 'jpmap-backup-v1', exportedAt: new Date().toISOString(), payload: getSnapshot() }, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob), a = document.createElement('a');
      a.href = url; a.download = `jpmap-${new Date().toISOString().slice(0, 10)}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
    function restoreLocal(payload) {
      validate(payload);
      if (!confirm('用备份替换本机行程？已登录时会继续同步到该账号。当前内容会先自动备份。')) return;
      if (!controller.backup()) return;
      applySnapshot(clone(payload)); controller.changed(); listBackups();
    }
    document.getElementById('cloudImportBtn').addEventListener('click', () => document.getElementById('cloudImportFile').click());
    document.getElementById('cloudImportFile').addEventListener('change', async event => {
      try {
        const file = event.target.files[0]; if (!file) return;
        if (file.size > 4000000) throw new Error('备份文件过大');
        const data = JSON.parse(await file.text());
        if (data.format !== 'jpmap-backup-v1') throw new Error('这不是本网站导出的备份');
        restoreLocal(data.payload);
      } catch (error) { message.textContent = `导入失败：${error.message}`; }
      finally { event.target.value = ''; }
    });
    document.getElementById('cloudRestoreBtn').addEventListener('click', () => {
      try { restoreLocal(JSON.parse(localStorage.getItem(document.getElementById('cloudBackupSelect').value))); }
      catch (error) { message.textContent = `恢复失败：${error.message}`; }
    });
    // --- MCP token management (per-user hashed tokens for ChatGPT / AI assistants) ---
    const mcpGroup = document.getElementById('cloudMcpGroup');
    const mcpProviderSelect = document.getElementById('cloudMcpProvider');
    const mcpProviderIcon = document.getElementById('cloudMcpProviderIcon');
    const mcpLabelInput = document.getElementById('cloudMcpLabel');
    const mcpCreateBtn = document.getElementById('cloudMcpCreateBtn');
    const mcpCreatedBox = document.getElementById('cloudMcpCreated');
    const mcpUrlEl = document.getElementById('cloudMcpUrl');
    const mcpCopyBtn = document.getElementById('cloudMcpCopyBtn');
    const mcpStatus = document.getElementById('cloudMcpStatus');
    const mcpList = document.getElementById('cloudMcpList');
    function updateMcpProvider() {
      const provider = mcpProviderSelect?.value || 'ChatGPT';
      renderProviderIcon(mcpProviderIcon, provider);
      if (mcpLabelInput) {
        mcpLabelInput.placeholder = provider === 'other'
          ? '填写 AI 名称或备注，如 Cursor / 自用'
          : '备注（可选），如 主力号 / 个人号';
      }
    }
    updateMcpProvider();
    mcpProviderSelect?.addEventListener('change', updateMcpProvider);
    function setMcpStatus(text) {
      if (!mcpStatus) return;
      mcpStatus.hidden = !text;
      mcpStatus.textContent = text || '';
    }
    async function generateMcpToken() {
      const bytes = new Uint8Array(24);
      crypto.getRandomValues(bytes);
      const raw = 'jpm_' + Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
      const hash = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
      return { raw, hash };
    }
    async function rpcRaw(name, args) {
      const session = await auth.getSession();
      if (session.error) throw session.error;
      if (!session.data?.session) throw new Error('请先登录');
      const result = await db.rpc(name, args);
      if (result.error) throw new Error(result.error.message || '操作失败');
      return result.data;
    }
    async function refreshMcpTokens() {
      if (!mcpList || !controller.state().signedIn) return;
      setMcpStatus('正在读取已生成的 MCP 链接…');
      try {
        const rows = await rpcRaw('jpmap_list_mcp_tokens', {});
        const items = Array.isArray(rows) ? rows : [];
        mcpList.replaceChildren();
        setMcpStatus(items.length ? '' : '还没有生成 MCP 链接。');
        for (const item of items) {
          const row = document.createElement('div');
          row.className = 'cloud-mcp-item';
          const main = document.createElement('div');
          main.className = 'cloud-mcp-item-main';
          const icon = document.createElement('span');
          icon.className = 'mcp-provider-icon';
          icon.setAttribute('aria-hidden', 'true');
          renderProviderIcon(icon, detectMcpProvider(item.label));
          const info = document.createElement('div');
          const title = document.createElement('strong');
          title.textContent = item.label || 'AI 助理';
          const created = Date.parse(item.created_at);
          const used = Date.parse(item.last_used_at);
          const metaText = document.createElement('small');
          metaText.textContent = `创建于 ${Number.isFinite(created) ? new Date(created).toLocaleString('zh-CN') : '未知'}` +
            (Number.isFinite(used) ? ` · 最近使用 ${new Date(used).toLocaleString('zh-CN')}` : ' · 尚未使用');
          info.append(title, metaText);
          const revokeBtn = document.createElement('button');
          revokeBtn.type = 'button';
          revokeBtn.className = 'button secondary';
          revokeBtn.textContent = '吊销';
          revokeBtn.addEventListener('click', () => {
            if (!confirm(`吊销「${item.label || 'AI 助理'}」的 MCP 链接？吊销后该 AI 将无法再访问你的行程。`)) return;
            revokeBtn.disabled = true;
            action(async () => {
              await rpcRaw('jpmap_revoke_mcp_token', { p_id: item.id });
              await refreshMcpTokens();
            }).finally(() => { revokeBtn.disabled = false; });
          });
          main.append(icon, info);
          row.append(main, revokeBtn);
          mcpList.append(row);
        }
      } catch (error) {
        mcpList.replaceChildren();
        const hint = /jpmap_list_mcp_tokens|Could not find the function/i.test(error.message)
          ? '后端尚未启用 MCP：请先在 Supabase SQL Editor 运行 supabase/mcp-setup.sql 并部署 jpmap-mcp 函数。'
          : `读取 MCP 链接失败：${error.message}`;
        setMcpStatus(hint);
      }
    }
    if (mcpGroup) {
      mcpGroup.addEventListener('toggle', () => {
        if (mcpGroup.open) action(() => refreshMcpTokens());
      });
    }
    if (mcpCreateBtn) {
      mcpCreateBtn.addEventListener('click', () => {
        mcpCreateBtn.disabled = true;
        setMcpStatus('正在生成专属 MCP 链接…');
        action(async () => {
          try {
            const label = formatMcpLabel(mcpProviderSelect?.value || 'ChatGPT', mcpLabelInput?.value || '');
            const { raw, hash } = await generateMcpToken();
            await rpcRaw('jpmap_create_mcp_token', { p_label: label, p_token_hash: hash });
            if (mcpLabelInput) mcpLabelInput.value = '';
            const base = config.url.replace(/\/+$/, '');
            if (mcpUrlEl) mcpUrlEl.textContent = `${base}/functions/v1/jpmap-mcp/${raw}`;
            if (mcpCreatedBox) mcpCreatedBox.hidden = false;
            await refreshMcpTokens();
          } catch (error) {
            const hint = /jpmap_create_mcp_token|Could not find the function/i.test(error.message)
              ? '后端尚未启用 MCP：请先在 Supabase SQL Editor 运行 supabase/mcp-setup.sql。'
              : `生成失败：${error.message}`;
            setMcpStatus(hint);
          }
        }).finally(() => { mcpCreateBtn.disabled = false; });
      });
    }
    if (mcpCopyBtn && mcpUrlEl) {
      mcpCopyBtn.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(mcpUrlEl.textContent || '');
          mcpCopyBtn.textContent = '已复制';
          setTimeout(() => { mcpCopyBtn.textContent = '复制链接'; }, 1800);
        } catch (_) { setMcpStatus('浏览器未允许自动复制，请长按上方链接手动复制。'); }
      });
    }
    dialog.addEventListener('close', () => {
      if (mcpCreatedBox) mcpCreatedBox.hidden = true;
      if (mcpUrlEl) mcpUrlEl.textContent = '';
    });
    window.addEventListener('online', () => { if (controller?.state().signedIn) controller.sync(); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden && controller?.state().signedIn) controller.sync(); });
    // Restore a previous SDK session on page load; no anonymous sign-in or upload fallback.
    if (config?.publishableKey) action(() => {});
    return { initialize };
  }
  const api = { createController, summarizePayload, validate, detectMcpProvider, formatMcpLabel, mount };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.JP_CLOUD_SYNC = api;
})(typeof window === 'undefined' ? globalThis : window);
