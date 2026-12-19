// Free account + favourites client for entertainment.bd.
// Talks to /api/account. If the server is not configured yet (503), every
// call reports `configured: false` and the UI hides account features —
// guest browsing is unchanged either way.

export interface Account {
  id: string;
  name: string;
  email: string;
  createdAt: string;
}

export interface Favourite {
  itemId: string;
  itemType: string;
  title: string;
  url: string;
  thumbnailUrl: string;
  createdAt: string;
}

async function call(action: string, payload: Record<string, unknown> = {}) {
  const resp = await fetch('/api/account', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, ...payload }),
  });
  let data: any = {};
  try {
    data = await resp.json();
  } catch {
    /* ignore */
  }
  return { status: resp.status, data };
}

export async function fetchMe(): Promise<{ configured: boolean; account: Account | null }> {
  try {
    const { status, data } = await call('me');
    if (status === 503) return { configured: false, account: null };
    return { configured: true, account: data.account || null };
  } catch {
    return { configured: false, account: null };
  }
}

export async function registerAccount(name: string, email: string, password: string): Promise<Account> {
  const { status, data } = await call('register', { name, email, password });
  if (status >= 400) throw new Error(data.error || 'Account তৈরি করা যায়নি। আবার চেষ্টা করুন।');
  return data.account;
}

export async function loginAccount(email: string, password: string): Promise<Account> {
  const { status, data } = await call('login', { email, password });
  if (status >= 400) throw new Error(data.error || 'লগিন করা যায়নি। আবার চেষ্টা করুন।');
  return data.account;
}

export async function logoutAccount(): Promise<void> {
  try {
    await call('logout');
  } catch {
    /* ignore */
  }
}

export async function listFavourites(): Promise<Favourite[]> {
  try {
    const { status, data } = await call('list-favourites');
    if (status >= 400) return [];
    return Array.isArray(data.favourites) ? data.favourites : [];
  } catch {
    return [];
  }
}

export async function addFavourite(item: {
  id: string;
  contentType: string;
  title: string;
  url: string;
  thumbnailUrl: string;
}): Promise<void> {
  await call('add-favourite', {
    itemId: item.id,
    itemType: item.contentType,
    title: item.title,
    url: item.url,
    thumbnailUrl: item.thumbnailUrl,
  });
}

export async function removeFavourite(itemId: string): Promise<void> {
  await call('remove-favourite', { itemId });
}
