import React, {useCallback, useEffect, useMemo, useRef, useState, type ReactNode} from 'react';
import {FlatList, Image, Pressable, ScrollView, Text, View, type FlatListProps, type ScrollViewInstance} from 'react-native';
import {BasketLoader} from '../BasketLoader';
import {mediaUrl, money, type Category, type Product, type StorefrontSnapshot} from '../storefront';
import {Photo} from './Photo';
import {storefrontInset, type StorefrontStyles} from './styles';

type MenuRow = {key: string; category?: Category; heading?: boolean; products?: Product[]};
type Props = {
  apiUrl: string;
  branchId: string | null;
  categories: Category[];
  hasSnapshot: boolean;
  cachedAt: number | null;
  loading: boolean;
  error: string;
  online: boolean;
  retry: () => void;
  stories: NonNullable<StorefrontSnapshot['stories']>;
  onStory: (index: number) => void;
  onLoyalty: () => void;
  onOpenProduct: (item: Product) => void;
  onQuickAdd: (item: Product) => void;
  onQuantity: (item: Product, direction: -1 | 1) => void;
  quantities: ReadonlyMap<string, number>;
  cartBusy: boolean;
  cartError: string;
  color: string;
  dark: boolean;
  styles: StorefrontStyles;
  branchNotice: ReactNode;
  fulfillmentNotice: ReactNode;
  activeOrders: ReactNode;
};

const storefrontIcons = {
  bonusStar: require('../icons/storefront/bonus_star.png'),
  bonusShade: require('../icons/storefront/bonus-shade.png'),
};

function StoryArtwork({url, apiUrl, title, styles}: {url?: string | null; apiUrl: string; title?: string | null; styles: StorefrontStyles}) {
  const [failed, setFailed] = useState(false);
  const source = mediaUrl(url, apiUrl);
  useEffect(() => setFailed(false), [source]);
  if (!source || failed) return <Text style={styles.storyFallback}>{title}</Text>;
  return (
    <>
      <Image source={{uri: source}} style={styles.storyBackdrop} blurRadius={16} resizeMode="cover" />
      <Image source={{uri: source}} style={styles.storyForeground} resizeMode="contain" onError={() => setFailed(true)} />
    </>
  );
}

export function MenuScreen({
  apiUrl, branchId, categories, hasSnapshot, cachedAt, loading, error, online, retry,
  stories, onStory, onLoyalty, onOpenProduct, onQuickAdd, onQuantity, quantities,
  cartBusy, cartError, color, dark, styles, branchNotice, fulfillmentNotice, activeOrders,
}: Props) {
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const menuScroll = useRef<FlatList<MenuRow>>(null);
  const categoryScroll = useRef<ScrollViewInstance>(null);
  const chipOffsets = useRef<Record<string, number>>({});
  const categoryBarHeight = useRef(72);
  const categoryJump = useRef<{index: number; attempts: number} | null>(null);
  const jumpTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeCategoryId = categories.some(category => category.id === categoryId) ? categoryId : categories[0]?.id;
  const activateCategory = useCallback((id: string) => {
    if (activeCategoryId === id) return;
    setCategoryId(id);
    const offset = chipOffsets.current[id];
    if (offset !== undefined) categoryScroll.current?.scrollTo({
      x: id === categories[0]?.id ? 0 : Math.max(0, offset - storefrontInset),
      animated: true,
    });
  }, [activeCategoryId, categories]);
  const menuRows = useMemo(() => {
    const rows: MenuRow[] = [{key: 'category-bar'}];
    for (const category of categories) {
      rows.push({key: `category/${category.id}`, category, heading: true});
      const items = category.products.filter(product => product.is_active !== false);
      for (let index = 0; index < items.length; index += 2) {
        rows.push({key: `${category.id}/${items[index].id}`, category, products: items.slice(index, index + 2)});
      }
      if (!items.length) rows.push({key: `empty/${category.id}`, category, products: []});
    }
    return rows;
  }, [categories]);
  const categoryChanged = useRef(activateCategory);
  categoryChanged.current = activateCategory;
  const onVisibleRows = useRef<NonNullable<FlatListProps<MenuRow>['onViewableItemsChanged']>>(({viewableItems}) => {
    const row = viewableItems.find(entry => entry.item.category);
    const jump = categoryJump.current;
    if (jump && !viewableItems.some(entry => entry.index === jump.index)) return;
    if (jump) {
      categoryJump.current = null;
      return;
    }
    if (row?.item.category) categoryChanged.current(row.item.category.id);
  }).current;
  const scrollToCategory = useCallback((id: string) => {
    const index = menuRows.findIndex(row => row.heading && row.category?.id === id);
    if (index < 0 || !menuScroll.current) return;
    if (jumpTimer.current) clearTimeout(jumpTimer.current);
    categoryJump.current = {index, attempts: 0};
    activateCategory(id);
    menuScroll.current.scrollToIndex({index, viewOffset: categoryBarHeight.current, animated: true});
  }, [activateCategory, menuRows]);
  useEffect(() => {
    categoryJump.current = null;
    chipOffsets.current = {};
    return () => { if (jumpTimer.current) clearTimeout(jumpTimer.current); };
  }, [branchId]);
  return (
    <>
      {loading && !hasSnapshot ? (
        <View style={styles.center}>
          <BasketLoader label="Загружаем меню…" color={color} dark={dark} />
        </View>
      ) : null}
      {(error || (!online && !loading)) && !hasSnapshot ? (
        <View style={styles.center}>
          <Text style={styles.emptyTitle}>Меню пока недоступно</Text>
          <Text style={styles.muted}>{error || 'Сохранённого меню нет. Подключитесь к сети.'}</Text>
          <Pressable
            accessibilityRole="button"
            onPress={retry}
            style={[styles.retry, {backgroundColor: color}]}
          >
            <Text style={styles.retryText}>Повторить</Text>
          </Pressable>
        </View>
      ) : null}
      {hasSnapshot ? (
        <FlatList
          key={branchId}
          ref={menuScroll}
          data={menuRows}
          keyExtractor={row => row.key}
          stickyHeaderIndices={[1]}
          showsVerticalScrollIndicator={false}
          initialNumToRender={8}
          windowSize={7}
          onViewableItemsChanged={onVisibleRows}
          onScrollBeginDrag={() => { categoryJump.current = null; }}
          onScrollToIndexFailed={({index, averageItemLength}) => {
            const jump = categoryJump.current;
            if (!jump || jump.index !== index) return;
            menuScroll.current?.scrollToOffset({offset: Math.max(0, averageItemLength * index - categoryBarHeight.current), animated: false});
            if (jump.attempts++ >= 5) { categoryJump.current = null; return; }
            jumpTimer.current = setTimeout(() => {
              if (categoryJump.current === jump)
                menuScroll.current?.scrollToIndex({index, viewOffset: categoryBarHeight.current, animated: true});
            }, 100);
          }}
          ListHeaderComponent={(
          <View style={styles.storefrontTop}>
            {loading && online && !cachedAt ? <BasketLoader label="Обновляем меню…" compact color={color} dark={dark} /> : null}
            {!online || error || cachedAt ? <Pressable accessibilityRole="button"
              onPress={retry} style={styles.inlineError}>
              <Text style={[styles.inlineErrorText, {color}]}>
                {cachedAt ? `Меню от ${new Date(cachedAt).toLocaleString('ru-RU')}. ` : ''}
                {error || (!online ? 'Нет связи с сервером. Повторить' : 'Проверяем актуальность меню…')}
              </Text>
            </Pressable> : null}
            {branchNotice}
            {stories.length > 0 ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                snapToInterval={156}
                decelerationRate="fast"
                style={styles.storyStrip}
                contentContainerStyle={styles.stories}
              >
                {stories.map((story, index) => (
                    <Pressable
                      key={story.id}
                      style={styles.story}
                      accessibilityRole="button"
                      accessibilityLabel={story.text ?? 'История'}
                      onPress={() => onStory(index)}
                    >
                      <StoryArtwork url={story.photo_url} apiUrl={apiUrl} title={story.text} styles={styles} />
                    </Pressable>
                  ))}
              </ScrollView>
            ) : null}
            {fulfillmentNotice}
            {activeOrders}
          </View>
          )}
          renderItem={({item}) => !item.category ? (
          <View style={styles.categoryBarShell} onLayout={event => {categoryBarHeight.current = event.nativeEvent.layout.height;}}>
            <View style={styles.categoryBar}>
              <ScrollView ref={categoryScroll} horizontal showsHorizontalScrollIndicator={false}
                style={styles.categoryViewport} contentContainerStyle={styles.categories}>
                <Pressable accessibilityRole="button" accessibilityLabel="Бонусы" onPress={onLoyalty}
                  style={[styles.chip, styles.bonusChip, {
                    borderColor: color + '29',
                    boxShadow: `0px 3px 10px ${color}26, inset 0px 1px 0px #FFFFFFD9, inset 0px -1px 2px ${color}16`,
                  }]}>
                  <View pointerEvents="none" style={styles.bonusShadeFrame}>
                    <Image source={storefrontIcons.bonusShade} resizeMode="stretch"
                      style={[styles.bonusShade, {tintColor: color}]} />
                  </View>
                  <Image source={storefrontIcons.bonusStar} style={[styles.bonusStar, {tintColor: color}]} />
                  <Text style={[styles.chipText, styles.bonusLabel, {color}]}>Бонусы</Text>
                </Pressable>
                {categories.map((category) => (
                  <Pressable
                    key={category.id}
                    accessibilityRole="button"
                    accessibilityState={{selected: activeCategoryId === category.id}}
                    onLayout={event => {chipOffsets.current[category.id] = event.nativeEvent.layout.x;}}
                    onPress={() => scrollToCategory(category.id)}
                    style={[styles.chip, activeCategoryId === category.id && {backgroundColor: color}]}
                  >
                    <Text style={[styles.chipText, activeCategoryId === category.id && styles.activeChipText]}>
                      {category.name}
                    </Text>
                  </Pressable>
                ))}
              </ScrollView>
            </View>
          </View>
          ) : item.heading ? (
            <View style={styles.categoryBlock}>
              <Text accessibilityRole="header" style={styles.categoryTitle}>{item.category.name}</Text>
            </View>
          ) : (
            <ProductRow products={item.products ?? []} apiUrl={apiUrl} color={color} styles={styles}
              onOpen={onOpenProduct} onQuickAdd={onQuickAdd} onQuantity={onQuantity}
              quantities={quantities} busy={cartBusy} />
          )}
          ListFooterComponent={(
            <View style={styles.footerContent}>
          {!categories.length ? (
            <View style={styles.empty}>
              <Text style={styles.emptyTitle}>В этом филиале пока нет блюд</Text>
              <Text style={styles.muted}>Загляните позже или выберите другой филиал.</Text>
            </View>
          ) : null}
          {!!cartError && <Text style={styles.cartError}>{cartError}</Text>}
            </View>
          )}
        />
      ) : null}
    </>
  );
}

function ProductRow({
  products,
  apiUrl,
  color,
  styles,
  onOpen,
  onQuickAdd,
  onQuantity,
  quantities,
  busy,
}: {
  products: Product[];
  apiUrl: string;
  color: string;
  styles: StorefrontStyles;
  onOpen: (item: Product) => void;
  onQuickAdd: (item: Product) => void;
  onQuantity: (item: Product, direction: -1 | 1) => void;
  quantities: ReadonlyMap<string, number>;
  busy: boolean;
}) {
  return (
    <View style={styles.productRow}>
      {!products.length && <Text style={styles.muted}>В этой категории пока нет блюд.</Text>}
      <View style={styles.grid}>
        {products.map((product) => {
          const stopped = !!product.stopped;
          const quantity = quantities.get(product.id) ?? 0;
          const image =
            product.photo_variants?.find((variant) => variant.width >= 384)?.url ?? product.photo_url;
          return (
            <View
              key={product.id}
              style={[styles.card, stopped && styles.disabled]}
            >
              <Pressable accessibilityRole="button" accessibilityLabel={`Открыть ${product.name}`}
                accessibilityState={{disabled: stopped}} disabled={stopped} onPress={() => onOpen(product)} style={styles.cardOpen}>
                <Photo url={image} apiUrl={apiUrl} style={styles.cardPhoto} styles={styles} />
                <Text style={styles.cardTitle} numberOfLines={2}>{product.name}</Text>
              </Pressable>
              {quantity && !stopped ? <View style={[styles.cardControls, {backgroundColor: color}]}>
                <Pressable accessibilityRole="button" accessibilityLabel={`Убрать ${product.name}`}
                  disabled={busy} onPress={() => onQuantity(product, -1)} style={styles.cardControl}>
                  <Text style={styles.cardControlText}>−</Text>
                </Pressable>
                <Text style={styles.cardControlText}>{quantity}</Text>
                <Pressable accessibilityRole="button" accessibilityLabel={`Добавить ${product.name}`}
                  disabled={busy} onPress={() => onQuantity(product, 1)} style={styles.cardControl}>
                  <Text style={styles.cardControlText}>+</Text>
                </Pressable>
              </View> : <Pressable accessibilityRole="button" accessibilityLabel={`${stopped ? 'Нет в наличии' : 'Добавить'} ${product.name}${stopped ? '' : ', ' + money(product.price)}`}
                accessibilityState={{disabled: stopped || busy}} disabled={stopped || busy}
                onPress={() => onQuickAdd(product)}
                style={[styles.cardPrice, stopped ? styles.cardStopped : {backgroundColor: color}]}>
                <Text style={styles.cardPriceText}>{stopped ? 'Нет в наличии' : money(product.price)}</Text>
              </Pressable>}
            </View>
          );
        })}
      </View>
    </View>
  );
}
