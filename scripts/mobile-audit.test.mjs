import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {runInNewContext} from 'node:vm';
import ts from 'typescript';

function load(name, dependencies = {}) {
  const filename = name.endsWith('.tsx') ? name : name + '.ts';
  const source = readFileSync(new URL(`../src/${filename}`, import.meta.url), 'utf8');
  const {outputText} = ts.transpileModule(source, {
    fileName: filename,
    compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React},
  });
  const exports = {};
  runInNewContext(outputText, {
    exports, require: id => dependencies[id], Error, AbortController, setInterval, clearInterval, setTimeout, clearTimeout,
  }, {filename: name});
  return exports;
}

function diagnosticsFixture(device) {
  const mobileHttp = load('mobileHttp');
  const platform = {device};
  const sessionStorage = load('sessionStorage', {'./platform/mobileDevice': platform, './mobileHttp': mobileHttp});
  return load('diagnosticsApi', {'./platform/mobileDevice': platform, './mobileHttp': mobileHttp, './sessionStorage': sessionStorage});
}

function hookRuntime() {
  let index = 0;
  let effects = [];
  const slots = [];
  const slot = () => slots[index++] ??= {};
  function changed(state, dependencies) {
    const different = !state.dependencies || state.dependencies.length !== dependencies.length ||
      dependencies.some((value, i) => !Object.is(value, state.dependencies[i]));
    state.dependencies = dependencies;
    return different;
  }
  const hooks = {
    useCallback(callback, dependencies) {
      const state = slot();
      if (changed(state, dependencies)) state.callback = callback;
      return state.callback;
    },
    useMemo(compute, dependencies) {
      const state = slot();
      if (changed(state, dependencies)) state.value = compute();
      return state.value;
    },
    useRef(current) {
      return slot().ref ??= {current};
    },
    useState(initial) {
      const state = slot();
      if (!('value' in state)) state.value = typeof initial === 'function' ? initial() : initial;
      return [state.value, next => { state.value = typeof next === 'function' ? next(state.value) : next; }];
    },
    useEffect(effect, dependencies) {
      const state = slot();
      if (changed(state, dependencies)) effects.push(() => {
        state.cleanup?.();
        state.cleanup = effect();
      });
    },
  };
  return {
    hooks,
    render(callback) {
      index = 0;
      effects = [];
      const value = callback();
      for (const effect of effects) effect();
      return value;
    },
    unmount() {
      for (const state of slots) state.cleanup?.();
    },
  };
}

const tick = () => new Promise(setImmediate);
const config = {apiUrl: 'https://test.example', registryAppId: 'registry'};
const owner = 'guest-a';
const branch = {id: 'branch-a'};
const fulfillment = {confirmed: {mode: 'pickup', branchId: branch.id}};
const model = load('cart/cart');
const {orderTimes} = await import('../src/orderTime.ts');
const fulfillmentModel = load('fulfillment/fulfillment');
const pendingKey = model.checkoutStorageKey(config, owner);
const order = {owner, key: 'operation', branch: branch.id, body: {branch_id: branch.id, cart_id: 'cart', cart_revision: 'rev'}};

function cartFixture(handler, onScheduleChanged) {
  const runtime = hookRuntime();
  const storage = new Map();
  const calls = [];
  const orders = [];
  let nextId = 0;
  const device = {
    uuid: async () => 'operation-' + (++nextId),
    read: async key => storage.get(key) ?? null,
    write: async (key, value) => value === null ? storage.delete(key) : storage.set(key, value),
    clearStoragePrefix: async prefix => {
      for (const key of storage.keys()) if (key.startsWith(prefix)) storage.delete(key);
    },
  };
  const diagnostics = diagnosticsFixture(device);
  const privateDraftStorage = load('cart/privateDraftStorage', {
    './cart': model, '../diagnosticsApi': diagnostics, '../mobileHttp': diagnostics, '../platform/mobileDevice': {device}, '../sessionStorage': diagnostics,
  });
  const checkoutQuote = load('cart/checkoutQuote', {
    '../mobileHttp': diagnostics, '../fulfillment/fulfillment': {...fulfillmentModel, fulfillmentMethods: () => ['pickup']},
    '../orderTime': {orderTimes}, './cart': model,
  });
  const cart = load('cart/useCart', {
    './checkoutQuote': checkoutQuote,
    './privateDraftStorage': privateDraftStorage,
    './cart': model,
    '../diagnosticsApi': diagnostics, '../mobileHttp': diagnostics, '../platform/mobileDevice': {device}, '../sessionStorage': diagnostics,
    '../fulfillment/fulfillment': {...fulfillmentModel, fulfillmentMethods: () => ['pickup']},
    '../orderTime': {orderTimes},
    react: runtime.hooks,
    'react-native': {AppState: {addEventListener: () => ({remove() {}})}},
  });
  const api = async request => {
    calls.push(request);
    return handler(request, diagnostics.ApiError);
  };
  return {
    ...cart, storage, calls, orders,
    render: () => runtime.render(() => cart.useCart({
      api, config, owner, branch, fulfillment, onOrder: id => orders.push(id), onScheduleChanged,
    })),
  };
}

test('logout removes each private scope and an in-flight receipt cannot recreate it', async () => {
  let release;
  let entered;
  const started = new Promise(resolve => { entered = resolve; });
  const blocked = new Promise(resolve => { release = resolve; });
  const app = cartFixture(async ({path}, ApiError) => {
    if (path.includes('/recovery')) throw new ApiError(404, 'order_not_found');
    entered();
    await blocked;
    return {data: {id: 'accepted-order'}};
  });
  app.storage.set(pendingKey, JSON.stringify(order));
  const otherBranch = model.cartStorageKey(config, owner, 'branch-b');
  const otherOwner = model.checkoutStorageKey(config, 'guest-b');
  const legacy = `${config.apiUrl}/${config.registryAppId}/checkout/${owner}`;
  for (const key of [otherBranch, otherOwner, legacy]) app.storage.set(key, '{}');
  app.render();
  await tick();
  const submitting = app.render().retry();
  await started;
  await app.clearPrivateDrafts(config, owner);
  release();
  assert.equal(await submitting, false);
  assert.deepEqual([...app.storage.keys()], [otherOwner]);
  assert.deepEqual(app.orders, []);
});

test('a known combo rejection unlocks the draft and keeps the item editable', async () => {
  const app = cartFixture(async ({path}, ApiError) => {
    if (path.includes('/recovery')) throw new ApiError(404, 'order_not_found');
    throw new ApiError(422, 'combo_requires_delivest');
  });
  const draft = {cart: null, lines: [{id: 'combo', quantity: 1}], targets: []};
  app.storage.set(pendingKey, JSON.stringify(order));
  app.storage.set(model.cartStorageKey(config, owner, branch.id), JSON.stringify(draft));
  app.render();
  await tick();
  assert.equal(await app.render().retry(), false);
  const updated = app.render();
  assert.equal(updated.pending, null);
  assert.equal(updated.draft.lines[0].id, 'combo');
  assert.match(updated.error, /Комбо недоступно/);
  assert.equal(app.storage.has(pendingKey), false);
  assert.equal(await updated.retry(), false);
  assert.equal(app.calls.filter(request => request.method === 'POST').length, 1);
});

for (const code of [
  'preorder_unavailable', 'cook_by_outside_hours',
  'promo_certificate_invalid', 'promo_certificate_changed', 'promo_certificate_unavailable', 'promo_certificate_incompatible',
]) {
  test(`a known checkout rejection (${code}) clears the pending operation and preserves the cart`, async () => {
    const app = cartFixture(async ({path}, ApiError) => {
      if (path.includes('/recovery')) throw new ApiError(404, 'order_not_found');
      throw new ApiError(422, code);
    });
    const cartKey = model.cartStorageKey(config, owner, branch.id);
    const draft = {cart: null, lines: [{id: 'pizza', quantity: 1}], targets: []};
    app.storage.set(pendingKey, JSON.stringify(order));
    app.storage.set(cartKey, JSON.stringify(draft));
    app.render();
    await tick();
    assert.equal(await app.render().retry(), false);
    assert.equal(app.render().pending, null);
    assert.equal(app.render().draft.lines[0].id, 'pizza');
    assert.equal(app.storage.has(pendingKey), false);
    assert.equal(await app.render().retry(), false);
    assert.equal(app.calls.filter(request => request.method === 'POST').length, 1);
  });
}

test('checkout preserves the pending operation after an unknown validation reply or server error', async () => {
  for (const [status, code] of [[422, 'order_failed'], [503, 'promo_certificate_unavailable']]) {
    const app = cartFixture(async ({path}, ApiError) => {
      if (path.includes('/recovery')) throw new ApiError(404, 'order_not_found');
      throw new ApiError(status, code);
    });
    app.storage.set(pendingKey, JSON.stringify(order));
    app.render();
    await tick();
    assert.equal(await app.render().retry(), false);
    const updated = app.render();
    assert.equal(updated.pending.key, order.key);
    assert.equal(app.storage.get(pendingKey), JSON.stringify(order));
    assert.match(updated.error, /Восстановить заказ/);
  }
});

test('pickup checkout uses the updated cart preparation without switching branches', () => {
  const runtime = hookRuntime();
  const element = (type, props, ...children) => ({type, props, children});
  const native = new Proxy({StyleSheet: {create: styles => styles, hairlineWidth: 1}}, {
    get: (target, key) => target[key] ?? key,
  });
  const {CheckoutForm} = load('cart/CheckoutForm.tsx', {
    react: {...runtime.hooks, createElement: element},
    'react-native': native,
    'react-native-safe-area-context': {},
    '../BasketLoader': {},
    '../CheckIcon': {},
    '../fulfillment/fulfillment': fulfillmentModel,
    '../profile/profile': {},
    '../orderTime': {orderTimes},
    '../storefront': {money: String},
    './cart': model,
  });
  const now = new Date('2026-12-01T09:00:00Z');
  const info = {
    timezone: 'UTC', timing_mode: 'calculated',
    working_hours: {tuesday: {enabled: true, open: '10:00', close: '22:00'}},
  };
  const branch = {id: 'branch-a', name: 'Cafe', branch_info: info};
  const fulfillment = {
    mode: 'pickup', confirmed: {branchId: branch.id, mode: 'pickup'}, methods: ['pickup'],
    scheduleContext: {info, now, zoneMinutes: null},
  };
  const basket = {
    clearPreview() {}, online: true, paymentState: 'ready', paymentConfig: {methods: ['cash'], saved: []},
    quantity: 1, maxStars: 0,
  };
  const render = prep_minutes => runtime.render(() => CheckoutForm({
    branch, fulfillment, visible: false,
    basket: {...basket, draft: {lines: [], targets: [], cart: {prep_minutes, items: [], total_amount: 100}}},
  }));
  function find(node, match) {
    if (Array.isArray(node)) return node.map(child => find(child, match)).find(Boolean);
    if (!node?.props) return;
    if (match(node.props)) return node.props;
    return find(node.children, match);
  }
  const timeControl = (tree) => find(tree, props => props.caption === 'Изменить время получения');
  const submit = (tree) => find(tree, props => props.label === 'Оформить заказ');

  assert.match(timeControl(render(25)).title, /10:25/);
  assert.match(timeControl(render(50)).title, /10:50/);
  timeControl(render(25)).onPress();
  find(render(25), props => props.schedule?.days.length).onConfirm('2026-12-01T10:25:00');
  const updated = render(50);
  assert.equal(submit(updated).disabled, true);
  timeControl(updated).onPress();
  const chooser = find(render(50), props => props.schedule?.days.length);
  assert.equal(chooser.schedule.isAvailable('2026-12-01T10:25:00'), false);
  assert.equal(chooser.schedule.isAvailable('2026-12-01T10:50:00'), true);
});

test('a stale preorder rejected on the first attempt can be submitted again with a different slot and key', async () => {
  const cartKey = model.cartStorageKey(config, owner, branch.id);
  const remoteCart = {
    id: 'cart', revision: 'revision', fulfillment_type: 'pickup', total_amount: 100,
    items: [{key: 'row', product_id: 'pizza', quantity: 1, total_price: 100, price: 100}],
  };
  const writes = [];
  let refreshes = 0;
  const app = cartFixture(async ({path, key, body}, ApiError) => {
    if (path.includes('/bootstrap')) return {
      selected_branch: {...branch, branch_info: {timezone: 'UTC', payment_methods: ['cash']}},
    };
    if (path.startsWith('/client/cart?')) return {data: remoteCart};
    assert.equal(path, '/client/orders');
    writes.push({key, time: body.cook_by});
    if (writes.length === 1) throw new ApiError(422, 'preorder_unavailable');
    return {data: {id: 'accepted-order'}};
  }, () => { refreshes++; });
  const slot = hours => new Date(Date.now() + hours * 3_600_000).toISOString().slice(0, 16) + ':00';
  const options = {payment: 'cash', time: slot(2), spendStars: false, saveMethod: false, comment: ''};
  app.render();
  await tick();
  assert.equal(await app.render().submit(options, 100), false);
  assert.equal(refreshes, 1);
  assert.equal(app.storage.has(pendingKey), false);
  assert.equal(JSON.parse(app.storage.get(cartKey)).lines[0].productId, 'pizza');

  const nextTime = slot(4);
  assert.equal(await app.render().submit({...options, time: nextTime}, 100), true);
  assert.deepEqual(writes, [{key: 'operation-1', time: options.time}, {key: 'operation-2', time: nextTime}]);
  assert.deepEqual(app.orders, ['accepted-order']);
  assert.equal(app.storage.has(cartKey), false);
});

test('a lost checkout reply keeps the original key and recovers its receipt before another POST', async () => {
  let posted = false;
  let recovered = false;
  const app = cartFixture(async ({path, key, body}, ApiError) => {
    assert.equal(key, order.key);
    if (path.includes('/recovery')) {
      if (!recovered) throw new ApiError(404, 'order_not_found');
      return {data: {id: 'accepted-order'}};
    }
    assert.equal(posted, false);
    assert.deepEqual({...body}, order.body);
    posted = true;
    throw new Error('reply was lost');
  });
  app.storage.set(pendingKey, JSON.stringify(order));
  app.render();
  await tick();
  assert.equal(await app.render().retry(), false);
  assert.equal(app.render().pending.key, order.key);
  recovered = true;
  assert.equal(await app.render().retry(), true);
  assert.equal(JSON.parse(app.storage.get(pendingKey)).receipt.id, 'accepted-order');
  await app.render().acknowledgeReceipt('accepted-order');
  assert.equal(app.storage.has(pendingKey), false);
});

test('payment conflict replaces the options in the open form and never posts the disabled method', async () => {
  let methods = ['cash'];
  const app = cartFixture(async ({path}) => {
    if (path.includes('/bootstrap')) return {selected_branch: {...branch, branch_info: {payment_methods: methods}}};
    if (path.includes('/loyalty')) return {data: {enabled: false, balance: 0}};
    assert.fail(`Unexpected request ${path}`);
  });
  app.render();
  await tick();
  await app.render().refreshPayment();
  assert.equal(app.render().paymentConfig.methods.join(','), 'cash');
  methods = ['card_offline'];
  assert.equal(await app.render().submit({payment: 'cash'}, 100), false);
  assert.match(app.render().error, /Способ оплаты больше недоступен/);
  assert.equal(app.render().paymentConfig.methods.join(','), 'card_offline');
  assert.equal(app.render().paymentState, 'ready');
  assert.ok(app.calls.every(request => request.method !== 'POST'));
});

test('a transient push SDK failure preserves the registration, with rotation and revocation on retry', async () => {
  const runtime = hookRuntime();
  const calls = [];
  let foreground;
  let permission = true;
  let token = 'first';
  let sdkUnavailable = false;
  const device = {
    notificationsAllowed: async () => permission,
    pushFixtureEnabled: async () => false,
    installationId: async () => 'installation',
    pushToken: async () => {
      if (sdkUnavailable) throw new Error('SDK unavailable');
      return token;
    },
  };
  const {useMobilePush} = load('useMobilePush', {
    react: runtime.hooks,
    'react-native': {
      AppState: {currentState: 'active', addEventListener: (_, listener) => {
        foreground = listener;
        return {remove() {}};
      }},
      DeviceEventEmitter: {addListener: () => ({remove() {}})},
    },
    './platform/mobileDevice': {device},
  });
  const api = async request => calls.push([request.method, request.body?.push_token]);
  const render = () => runtime.render(() => useMobilePush(api, 'session', true));
  try {
    render();
    await tick();
    sdkUnavailable = true;
    foreground('active');
    await tick();
    assert.equal(render().registered, true);
    assert.deepEqual(calls, [['PUT', 'first']]);
    sdkUnavailable = false;
    token = 'next';
    foreground('active');
    await tick();
    permission = false;
    foreground('active');
    await tick();
    assert.deepEqual(calls, [['PUT', 'first'], ['PUT', 'next'], ['DELETE', undefined]]);
  } finally {
    runtime.unmount();
  }
});

async function navigationFixture(initialUrl, request) {
  const runtime = hookRuntime();
  const links = await import('../src/mobileLinks.ts');
  const storage = new Map();
  let listener;
  const device = {
    read: async key => storage.get(key) ?? null,
    write: async (key, value) => value === null ? storage.delete(key) : storage.set(key, value),
  };
  const diagnostics = diagnosticsFixture(device);
  const {useMobileNavigation} = load('useMobileNavigation', {
    react: runtime.hooks,
    'react-native': {Linking: {
      getInitialURL: () => initialUrl,
      addEventListener: (event, callback) => {
        assert.equal(event, 'url');
        listener = callback;
        return {remove() { listener = undefined; }};
      },
    }},
    './diagnosticsApi': diagnostics, './mobileHttp': diagnostics, './platform/mobileDevice': {device}, './sessionStorage': diagnostics,
    './mobileLinks': links,
  });
  return {
    render: (overrides = {}) => runtime.render(() => useMobileNavigation({
      active: true, ready: true, sessionId: 'session-a', linkHost: 'demo.example',
      storageKey: 'target', request, ...overrides,
    })),
    emit: url => listener({url}),
    storage,
  };
}

test('a product link waits for authorization and resumes with the same destination', async () => {
  const url = 'https://demo.example/center/product/pizza';
  const requests = [];
  const app = await navigationFixture(url, async options => { requests.push(options.path); });
  app.render({sessionId: null});
  await tick();
  app.render({sessionId: null});
  assert.deepEqual(requests, []);
  assert.equal(app.render({sessionId: null}).storefrontTarget, null);
  assert.equal(JSON.parse(app.storage.get('target')).type, 'product');
  app.render({sessionId: 'session-a'});
  await tick();
  assert.equal(app.render().storefrontTarget?.link.type, 'product');
  assert.deepEqual(requests, []);
});

test('launch intent and URL event open a campaign once during restoration', async () => {
  const campaign = 'd842ddfd-5761-4d85-9e45-108ed7ec0974';
  const url = `https://demo.example/mobile/campaign/${campaign}`;
  let restore;
  const calls = [];
  const app = await navigationFixture(new Promise(resolve => { restore = resolve; }), async options => {
    calls.push(options.path);
    return {data: {type: 'show_bonus'}};
  });
  app.render();
  app.emit(url);
  restore(url);
  await tick();
  app.render();
  await tick();
  assert.equal(app.render().bonusTargetVersion, 1);
  assert.deepEqual(calls, [`/client/mobile/campaigns/${campaign}/open`]);
  assert.equal(app.storage.has('target'), false);
});

test('a campaign link can be reopened after a network failure and deduplicates pending requests', async () => {
  const campaign = 'd842ddfd-5761-4d85-9e45-108ed7ec0974';
  const url = `https://demo.example/mobile/campaign/${campaign}`;
  let calls = 0;
  let finishRetry;
  const app = await navigationFixture(url, async () => {
    if (++calls === 1) throw new Error('offline');
    return new Promise(resolve => { finishRetry = resolve; });
  });
  app.render();
  await tick();
  app.render();
  await tick();
  assert.equal(JSON.parse(app.storage.get('target')).id, campaign);

  app.emit(url);
  await tick();
  app.render();
  assert.equal(calls, 2);
  app.emit(url);
  await tick();
  app.render();
  assert.equal(calls, 2);

  finishRetry({data: {type: 'show_bonus'}});
  await tick();
  assert.ok(app.render().bonusTargetVersion > 0);
  assert.equal(app.storage.has('target'), false);
});

test('a late campaign response cannot change navigation after switching owners', async () => {
  const campaign = 'd842ddfd-5761-4d85-9e45-108ed7ec0974';
  const orderId = '09743451-10b7-4a0f-9f62-af675dcbadbf';
  let respond;
  const app = await navigationFixture(null, () => new Promise(resolve => { respond = resolve; }));
  app.render();
  await tick();
  app.emit(`https://demo.example/mobile/campaign/${campaign}`);
  await tick();
  const old = app.render();
  await old.clear();
  app.render({sessionId: 'session-b'});
  app.emit(`https://demo.example/mobile/orders/demo-center/${orderId}`);
  await tick();
  app.render({sessionId: 'session-b'});
  respond({data: {type: 'apply_promo', value: 'PRIVATE'}});
  await tick();
  const current = app.render({sessionId: 'session-b'});
  assert.equal(current.orderTarget.id, orderId);
  assert.equal(current.destination, null);
  assert.equal(app.storage.has('target'), false);
});

test('a payment return waits for a restored session and exposes the exact order once', async () => {
  const orderId = '09743451-10b7-4a0f-9f62-af675dcbadbf';
  const app = await navigationFixture(`https://demo.example/mobile/orders/demo-center/${orderId}?payment=return`, () => {
    assert.fail('Only the order screen reads the linked order');
  });
  app.render({sessionId: null});
  await tick();
  assert.equal(app.render({sessionId: null}).orderTarget, null);
  assert.equal(JSON.parse(app.storage.get('target')).id, orderId);
  app.render();
  await tick();
  const restored = app.render().orderTarget;
  assert.equal(restored.id, orderId);
  assert.equal(app.render().orderTarget, restored);
  assert.equal(app.storage.has('target'), false);
});

test('catalog restores a saved branch offline and revalidates the same snapshot on reconnect', async () => {
  const runtime = hookRuntime();
  const storefront = await import('../src/storefront.ts');
  const scope = `${config.apiUrl}/${config.registryAppId}`;
  const branchStorageKey = `${scope}/${owner}/last-branch`;
  const catalogKey = `${scope}/catalog/branch-a`;
  const savedAt = Date.now() - 60_000;
  const branch = {id: 'branch-a', slug: 'north'};
  const revisions = {branches: 'branches-v1', stories: 'stories-v1', menu: 'menu-v1', franchise: 'brand-v1'};
  const snapshot = {branches: [branch], selected_branch: branch, menu: [], revisions};
  const storage = new Map([
    [branchStorageKey, branch.id],
    [catalogKey, JSON.stringify({version: 1, registration: config.registryAppId, savedAt, snapshot})],
  ]);
  const device = {
    read: async key => storage.get(key) ?? null,
    write: async (key, value) => storage.set(key, value),
  };
  const reactNative = {
    AppState: {currentState: 'active', addEventListener: () => ({remove() {}})},
    NativeModules: {StageDiagnostics: device},
  };
  const diagnostics = diagnosticsFixture(device);
  const {useCatalog} = load('menu/useCatalog', {
    react: runtime.hooks, 'react-native': reactNative,
    '../diagnosticsApi': diagnostics, '../mobileHttp': diagnostics, '../platform/mobileDevice': {device}, '../sessionStorage': diagnostics, '../storefront': storefront,
  });
  const calls = [];
  const api = async ({path}) => {
    calls.push(path);
    return {revisions};
  };
  const onReconnect = () => {};
  const render = online => runtime.render(() => useCatalog({
    api, config, online, onReconnect, branchStorageKey, writePrivate: device.write,
  }));
  render(false);
  await tick();
  render(false);
  await tick();
  const cached = render(false);
  assert.equal(cached.branch.id, branch.id);
  assert.equal(cached.cachedAt, savedAt);
  assert.deepEqual(calls, []);

  render(true);
  await tick();
  const refreshed = render(true);
  assert.equal(refreshed.branch.id, branch.id);
  assert.equal(refreshed.cachedAt, null);
  assert.deepEqual(calls, ['/client/storefront/v1/manifest?branch_id=branch-a']);
  assert.ok(JSON.parse(storage.get(catalogKey)).savedAt > savedAt);
  assert.equal(storage.get(branchStorageKey), 'branch-a');
  runtime.unmount();
});
