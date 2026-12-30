import {useCallback, useEffect, useRef, useState} from 'react';
import {Linking} from 'react-native';
import {ApiError, type ApiRequest} from './mobileHttp';
import {device} from './platform/mobileDevice';
import {targetFromLink, type MobileTarget as Target} from './mobileLinks';

type Destination = {title: string; promo?: string};
type Options = {
  active: boolean;
  ready: boolean;
  sessionId: string | null;
  linkHost: string;
  storageKey: string;
  request: ApiRequest;
};

export function useMobileNavigation({active, ready, sessionId, linkHost, storageKey, request}: Options) {
  const [target, setTarget] = useState<Target | null>(null);
  const [orderTarget, setOrderTarget] = useState<{id: string; version: number} | null>(null);
  const [storefrontTarget, setStorefrontTarget] = useState<{link: Extract<Target, {type: 'product' | 'cart'}>; version: number} | null>(null);
  const [promoTarget, setPromoTarget] = useState<{code: string} | null>(null);
  const [destination, setDestination] = useState<Destination | null>(null);
  const [bonusTargetVersion, setBonusTargetVersion] = useState(0);
  const targetVersion = useRef(0);
  const processingTarget = useRef<Target | null>(null);
  const retryableTarget = useRef<Target | null>(null);
  const currentTarget = useRef<Target | null>(null);
  const currentSession = useRef<string | null>(null);
  const targetWrites = useRef(Promise.resolve());
  const initialLinkLoaded = useRef(false);
  const initialLinkLoading = useRef(false);
  const queuedLink = useRef<string | null>(null);
  const readyForLink = useRef(false);

  const persistTarget = useCallback((value: Target | null) => {
    const next = targetWrites.current.catch(() => undefined)
      .then(() => device.write(storageKey, value && JSON.stringify(value)));
    targetWrites.current = next;
    return next;
  }, [storageKey]);

  const currentlyReady = useRef(ready);
  currentlyReady.current = ready;
  currentSession.current = sessionId;

  const clear = useCallback(() => {
    currentSession.current = null;
    currentTarget.current = null;
    queuedLink.current = null;
    processingTarget.current = null;
    retryableTarget.current = null;
    targetVersion.current++;
    setTarget(null);
    setOrderTarget(null);
    setStorefrontTarget(null);
    setPromoTarget(null);
    setDestination(null);
    setBonusTargetVersion(0);
    return persistTarget(null);
  }, [persistTarget]);

  const showUnavailable = useCallback(() => setDestination({title: 'Ссылка недоступна'}), []);
  const dismissDestination = () => setDestination(null);
  const openDestination = () => {
    if (destination?.promo) setPromoTarget({code: destination.promo});
    dismissDestination();
  };

  const acceptLink = useCallback(
    async (url: string | null | undefined) => {
      const next = url && targetFromLink(url, linkHost);
      if (!next) return;
      const current = currentTarget.current;
      if (current && current !== retryableTarget.current && JSON.stringify(current) === JSON.stringify(next)) return;
      retryableTarget.current = null;
      const version = ++targetVersion.current;
      currentTarget.current = next;
      await persistTarget(next);
      if (version === targetVersion.current) {
        setDestination(null);
        setStorefrontTarget(null);
        setPromoTarget(null);
        setTarget(next);
      }
    },
    [linkHost, persistTarget],
  );

  useEffect(() => {
    const subscription = Linking.addEventListener('url', ({url}) => {
      if (readyForLink.current) {
        void acceptLink(url).catch(() => undefined);
      } else {
        queuedLink.current = url;
      }
    });
    return () => subscription.remove();
  }, [acceptLink]);

  useEffect(() => {
    readyForLink.current = ready && !initialLinkLoading.current;
    if (!ready) {
      return;
    }
    if (initialLinkLoaded.current) {
      const queued = queuedLink.current;
      queuedLink.current = null;
      void acceptLink(queued).catch(() => undefined);
      return;
    }
    if (initialLinkLoading.current) return;
    initialLinkLoading.current = true;
    readyForLink.current = false;
    const version = targetVersion.current;
    void Promise.all([Linking.getInitialURL(), device.read(storageKey)])
      .then(async ([url, saved]) => {
        if (version === targetVersion.current) {
          if (saved) {
            targetVersion.current++;
            try {
              currentTarget.current = JSON.parse(saved);
              setTarget(currentTarget.current);
            } catch {
              // A corrupt saved value must not prevent an incoming link.
            }
          }
          const queued = queuedLink.current;
          queuedLink.current = null;
          await acceptLink(queued ?? url);
        }
      })
      .catch(() => undefined)
      .finally(() => {
        initialLinkLoaded.current = true;
        initialLinkLoading.current = false;
        readyForLink.current = currentlyReady.current;
        if (readyForLink.current) {
          const queued = queuedLink.current;
          queuedLink.current = null;
          void acceptLink(queued).catch(() => undefined);
        }
      });
  }, [acceptLink, ready, storageKey]);

  useEffect(() => {
    if (!active || !sessionId || !target || processingTarget.current === target ||
      currentTarget.current !== target) return;
    processingTarget.current = target;
    retryableTarget.current = null;
    const version = targetVersion.current;
    const isCurrent = () => version === targetVersion.current && currentSession.current === sessionId;
    async function follow(link: Target) {
      try {
        if (link.type === 'campaign') {
          const {data} = await request<{data: {type: string; value: string} | null}>({
            path: `/client/mobile/campaigns/${link.id}/open`,
            method: 'POST',
          });
          if (!isCurrent()) return;
          if (data?.type === 'show_bonus') {
            setBonusTargetVersion(version || 1);
          } else if (data?.type === 'apply_promo' && typeof data.value === 'string') {
            setDestination({title: 'Предложение', promo: data.value});
          } else {
            showUnavailable();
          }
        } else if (link.type === 'order') {
          setOrderTarget({id: link.id, version});
        } else {
          setStorefrontTarget({link, version});
        }
      } catch (error) {
        if (!isCurrent()) return;
        if (!(error instanceof ApiError) || ![403, 404, 410].includes(error.status)) {
          retryableTarget.current = link;
          return;
        }
        showUnavailable();
      }
      if (isCurrent()) {
        await persistTarget(null);
        if (!isCurrent()) return;
        currentTarget.current = null;
        setTarget(null);
      }
    }

    void follow(target).catch(() => undefined).finally(() => {
      if (processingTarget.current === target) processingTarget.current = null;
    });
  }, [active, request, persistTarget, sessionId, showUnavailable, target]);

  return {
    bonusTargetVersion, orderTarget, storefrontTarget, promoTarget, destination,
    showUnavailable, dismissDestination, openDestination, clear,
  };
}
