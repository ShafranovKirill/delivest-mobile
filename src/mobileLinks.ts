const branch = '[a-z0-9][a-z0-9_-]{0,99}';
const uuid = '[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}';
const productKey = '[a-z0-9_-]{1,160}';
const orderPath = new RegExp(`^/mobile/orders/${branch}/(${uuid})/?$`, 'i');
const campaignPath = new RegExp(`^/mobile/campaign/(${uuid})$`, 'i');
const productPath = new RegExp(`^/(${branch})/product/(${productKey})/?$`, 'i');
const menuPath = new RegExp(`^/(${branch})/?$`, 'i');
const cartPath = new RegExp(`^/(${branch})/checkout/?$`, 'i');

export function targetFromLink(raw: string, linkHost: string) {
  if (raw.length > 2048) return null;
  const match = /^https:\/\/([^/?#]+)(\/[^?#]*)?(\?[^#]*)?(?:#.*)?$/i.exec(raw);
  const authority = match?.[1].toLowerCase();
  const host = linkHost.toLowerCase();
  if (!match || (authority !== host && authority !== host + ':443')) return null;

  const path = match[2] ?? '/';
  const order = orderPath.exec(path);
  if (order) return {type: 'order' as const, id: order[1].toLowerCase()};

  const campaign = campaignPath.exec(path);
  if (campaign && !match[3] && !raw.includes('#')) {
    return {type: 'campaign' as const, id: campaign[1].toLowerCase()};
  }

  const product = productPath.exec(path);
  if (product) return {type: 'product' as const, branch: product[1], key: product[2]};

  const cart = cartPath.exec(path);
  if (cart) return {type: 'cart' as const, branch: cart[1]};

  const menu = menuPath.exec(path);
  const keys = match[3]?.slice(1).split('&').filter(pair => pair.startsWith('product='));
  const key = keys?.length === 1 ? keys[0].slice('product='.length) : null;
  if (menu && key && new RegExp(`^${productKey}$`, 'i').test(key)) {
    return {type: 'product' as const, branch: menu[1], key};
  }
  return null;
}

export type MobileTarget = NonNullable<ReturnType<typeof targetFromLink>>;
