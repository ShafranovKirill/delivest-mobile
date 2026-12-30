import {useCallback, useEffect, useRef, useState} from 'react';
import {AppState, Image} from 'react-native';
import {ApiError, type ApiRequest} from '../mobileHttp';
import {device} from '../platform/mobileDevice';
import {type DiagnosticsConfig} from '../mobileConfig';
import {
  fetchStorefront, initialStorefrontBranch, mediaUrl, readStorefrontCache,
  type Branch, type StorefrontSnapshot,
} from '../storefront';

type Options = {
  api: ApiRequest;
  config: DiagnosticsConfig;
  online: boolean;
  onReconnect: () => void;
  branchStorageKey: string;
  writePrivate: (key: string, value: string | null) => Promise<void>;
};

export function useCatalog({api, config, online, onReconnect, branchStorageKey, writePrivate}: Options) {
  const catalogScope = `${config.apiUrl}/${config.registryAppId}/catalog/`;
  const [cachedAt, setCachedAt] = useState<number | null>(null);
  const catalogRequest = useRef<AbortController | null>(null);
  const initialSnapshot = useRef<StorefrontSnapshot | null>(null);
  const [branchId, setBranchId] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<StorefrontSnapshot | null>(null);
  const [knownBranches, setKnownBranches] = useState<Branch[]>([]);
  const [theme, setTheme] = useState({
    name: config.displayName || 'Delivest',
    color: config.primary,
    dark: false,
    logo: null as string | null,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const generation = useRef(0);
  const activeBranch = useRef<string | null>(branchId);
  const snapshotRef = useRef<StorefrontSnapshot | null>(null);
  snapshotRef.current = snapshot;
  activeBranch.current = branchId;

  const saveSnapshot = useCallback((response: StorefrontSnapshot) => {
    const id = response.selected_branch?.id;
    if (!id || !response.revisions?.menu || !Array.isArray(response.menu)) return;
    void device.write(catalogScope + id, JSON.stringify({
      version: 1, registration: config.registryAppId, savedAt: Date.now(), snapshot: response,
    })).catch(() => undefined);
  }, [catalogScope, config.registryAppId]);

  const refresh = useCallback(async (id: string, previous = snapshotRef.current) => {
    if (!online) {
      onReconnect();
      return;
    }
    const requestGeneration = ++generation.current;
    catalogRequest.current?.abort();
    const request = new AbortController();
    catalogRequest.current = request;
    setLoading(true);
    try {
      const response = await fetchStorefront(options => api({...options, signal: request.signal}), id, previous);
      if (requestGeneration !== generation.current || id !== activeBranch.current) return;
      if (response.selected_branch?.id !== id) throw new Error('Филиал не найден');
      setKnownBranches(response.branches);
      setSnapshot(response);
      setCachedAt(null);
      setError('');
      saveSnapshot(response);
    } catch (reason) {
      if (requestGeneration !== generation.current || id !== activeBranch.current) return;
      if (reason instanceof ApiError && reason.status === 404) {
        try {
          const response = await api<StorefrontSnapshot>({path: '/client/storefront/v1/bootstrap', signal: request.signal});
          if (requestGeneration !== generation.current) return;
          const first = initialStorefrontBranch(response.branches, null);
          setKnownBranches(response.branches);
          if (first && first.id !== id) {
            setSnapshot(null);
            setCachedAt(null);
            setBranchId(first.id);
            return;
          }
        } catch {
          if (requestGeneration !== generation.current) return;
        }
        setError('Этот филиал недоступен. Выберите другой или повторите.');
      } else {
        setError('Не удалось связаться с сервером. Повторите загрузку меню.');
      }
    } finally {
      if (catalogRequest.current === request) catalogRequest.current = null;
      if (requestGeneration === generation.current && id === activeBranch.current) setLoading(false);
    }
  }, [api, onReconnect, online, saveSnapshot]);

  const initialize = useCallback(async () => {
    if (activeBranch.current) return;
    const requestGeneration = ++generation.current;
    setLoading(true);
    setError('');
    try {
      const savedBranch = await device.read(branchStorageKey).catch(() => null);
      if (requestGeneration !== generation.current) return;
      if (savedBranch) {
        setBranchId(savedBranch);
        return;
      }
      if (!online) {
        setLoading(false);
        setError('Сохранённого меню нет. Подключитесь к сети.');
        return;
      }
      const response = await api<StorefrontSnapshot>({path: '/client/storefront/v1/bootstrap'});
      if (requestGeneration !== generation.current) return;
      setKnownBranches(response.branches ?? []);
      const first = initialStorefrontBranch(response.branches ?? [], null);
      if (!first) throw new Error('Нет доступных филиалов');
      if (response.selected_branch?.id === first.id && Array.isArray(response.menu)) {
        initialSnapshot.current = response;
        setSnapshot(response);
        saveSnapshot(response);
      }
      setBranchId(first.id);
    } catch (reason) {
      if (requestGeneration === generation.current) {
        setError(reason instanceof Error ? reason.message : 'Не удалось загрузить филиалы');
        setLoading(false);
      }
    }
  }, [api, branchStorageKey, online, saveSnapshot]);

  useEffect(() => {
    void initialize();
    return () => { generation.current++; };
  }, [initialize]);

  useEffect(() => {
    if (!branchId) return;
    const requestGeneration = ++generation.current;
    const seed = initialSnapshot.current;
    initialSnapshot.current = null;
    if (online && seed?.selected_branch?.id === branchId) {
      setLoading(false);
    } else {
      void (async () => {
        let previous = snapshotRef.current?.selected_branch?.id === branchId ? snapshotRef.current : null;
        if (!previous) {
          try {
            const cached = readStorefrontCache(await device.read(catalogScope + branchId), config.registryAppId, branchId);
            if (requestGeneration !== generation.current) return;
            if (cached) {
              previous = cached.snapshot;
              setSnapshot(previous);
              setKnownBranches(previous.branches);
              setCachedAt(cached.savedAt);
            }
          } catch {
            if (requestGeneration !== generation.current) return;
            setError('Сохранённое меню повреждено.');
          }
        }
        if (requestGeneration !== generation.current) return;
        if (online) void refresh(branchId, previous);
        else setLoading(false);
      })();
    }
    return () => { generation.current++; catalogRequest.current?.abort(); };
  }, [branchId, catalogScope, config.registryAppId, online, refresh]);

  useEffect(() => {
    if (!branchId) return;
    void writePrivate(branchStorageKey, branchId).catch(() => undefined);
  }, [branchId, branchStorageKey, writePrivate]);

  useEffect(() => {
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'active' && activeBranch.current) void refresh(activeBranch.current);
    });
    return () => listener.remove();
  }, [refresh]);

  useEffect(() => {
    if (!online || !error || !branchId) return;
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') void refresh(branchId);
    }, 30_000);
    return () => clearInterval(timer);
  }, [branchId, error, online, refresh]);

  useEffect(() => {
    if (!online || !snapshot?.valid_until) return;
    const expiry = Date.parse(snapshot.valid_until);
    if (!Number.isFinite(expiry)) return;
    const delay = Math.max(1000, expiry - Date.now());
    const timer = setTimeout(() => {
      if (activeBranch.current) void refresh(activeBranch.current);
    }, delay);
    return () => clearTimeout(timer);
  }, [online, snapshot?.valid_until, refresh]);

  const selectBranch = useCallback((id: string) => {
    if (id === activeBranch.current) return false;
    generation.current += 1;
    catalogRequest.current?.abort();
    activeBranch.current = id;
    setSnapshot(null);
    setCachedAt(null);
    setLoading(true);
    setBranchId(id);
    return true;
  }, []);
  const brand = snapshot?.franchise;

  useEffect(() => {
    let current = true;
    const key = catalogScope + 'theme';
    void (async () => {
      try {
        const raw = await device.read(key);
        if (!current) return;
        const saved = raw ? JSON.parse(raw) : null;
        if (saved && typeof saved.name === 'string' && typeof saved.dark === 'boolean' &&
            /^#[0-9a-f]{6}$/i.test(saved.color) && (saved.logo === null || typeof saved.logo === 'string')) {
          const available = !saved.logo || (await Image.queryCache([saved.logo]))[saved.logo];
          if (current && available) setTheme(saved);
        }
      } catch {
        // The build profile provides the fallback theme.
      }
      if (!current || !brand || !online || cachedAt) return;
      const dark = brand.default_theme === 'dark';
      const candidate = (dark && brand.dark_primary_color) || brand.primary_color;
      const requestedLogo = (dark && brand.logo_dark_url) || brand.logo_url;
      const logo = mediaUrl(requestedLogo, config.apiUrl) ?? null;
      if (requestedLogo && !logo) return;
      const next = {
        name: brand.name || config.displayName || 'Delivest',
        color: candidate && /^#[0-9a-f]{6}$/i.test(candidate) ? candidate : config.primary,
        dark, logo,
      };
      try {
        if (logo && !await Image.prefetch(logo)) return;
      } catch {
        return;
      }
      if (!current) return;
      setTheme(next);
      void device.write(key, JSON.stringify(next)).catch(() => undefined);
    })();
    return () => { current = false; };
  }, [brand, cachedAt, catalogScope, config.apiUrl, config.primary, config.displayName, online]);
  const branch = snapshot?.selected_branch ?? knownBranches.find(item => item.id === branchId);
  const retry = useCallback(() => {
    if (!online) onReconnect();
    else if (activeBranch.current) void refresh(activeBranch.current);
    else void initialize();
  }, [initialize, onReconnect, online, refresh]);

  return {branch, branchId, selectBranch, snapshot, knownBranches, cachedAt, loading, error, theme, retry};
}
