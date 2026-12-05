import React, {useEffect, useState} from 'react';
import {Image, Text, View} from 'react-native';
import {mediaUrl} from '../storefront';
import type {StorefrontStyles} from './styles';

export function Photo({
  url,
  apiUrl,
  style,
  styles,
  contain = false,
}: {
  url?: string | null;
  apiUrl: string;
  style: object;
  styles: StorefrontStyles;
  contain?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  const source = mediaUrl(url, apiUrl);
  useEffect(() => setFailed(false), [source]);
  return (
    <View style={[styles.photoFallback, style]}>
      {source && !failed ? (
        <Image
          source={{uri: source}}
          style={styles.fullImage}
          resizeMode={contain ? 'contain' : 'cover'}
          onError={() => setFailed(true)}
        />
      ) : contain ? (
        <Text style={styles.muted}>Фото недоступно</Text>
      ) : null}
    </View>
  );
}
