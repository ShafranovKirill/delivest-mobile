import React, {useEffect, useState} from 'react';
import {
  BackHandler,
  Image,
  Keyboard,
  Pressable,
  ScrollView,
  StatusBar,
  Text,
  TextInput,
  View,
} from 'react-native';
import {Brand, formatPhone, PrimaryButton, styles} from './loginUi';
import {MobileApp} from './MobileApp';
import {StageDiagnostics} from './StageDiagnostics';
import {SafeAreaProvider, SafeAreaView} from 'react-native-safe-area-context';

type AppProfile = {
  appId: string;
  registryAppId: string;
  versionCode: number;
  environment: 'test' | 'production';
  displayName: string;
  apiUrl: string;
  linkHost: string;
  pushProjectId: string;
  diagnostics?: boolean;
  background: string;
  primary: string;
  textColor: string;
};

const tabs = [
  {label: 'Меню', icon: require('./icons/menu.png'), empty: 'Тестовый каталог пока пуст'},
  {label: 'Корзина', icon: require('./icons/basket.png'), empty: 'Корзина пока пуста'},
  {label: 'Бонусы', icon: require('./icons/bonus.png'), empty: 'Бонусов пока нет'},
  {label: 'Профиль', icon: require('./icons/profile.png'), empty: 'Вы вошли в тестовый профиль'},
] as const;

type Tab = (typeof tabs)[number];
type Step = 'phone' | 'confirmation' | 'tabs';

export default function App(profile: AppProfile) {
  if (profile.environment === 'test' && profile.diagnostics && profile.registryAppId) {
    return <StageDiagnostics config={profile} />;
  }
  if (profile.registryAppId || profile.environment === 'production') {
    return <MobileApp config={profile} />;
  }
  return <DemoApp {...profile} />;
}

function DemoApp(profile: AppProfile) {
  const [step, setStep] = useState<Step>('phone');
  const [phone, setPhone] = useState('');
  const [tab, setTab] = useState<Tab>(tabs[0]);
  const [focused, setFocused] = useState(false);
  const [phoneTouched, setPhoneTouched] = useState(false);
  const isDemo = profile.environment === 'test';
  const canContinue = isDemo && phone.length === 10;
  const phoneError = phoneTouched && phone.length > 0 && phone.length < 10 && !focused;

  useEffect(() => {
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      if (step === 'confirmation') {
        setStep('phone');
        return true;
      }
      if (step === 'tabs' && tab !== tabs[0]) {
        setTab(tabs[0]);
        return true;
      }
      return false;
    });
    return () => back.remove();
  }, [step, tab]);

  function updatePhone(input: string) {
    const formatted = formatPhone(input.replace(/\D/g, ''));
    setPhone(formatted.replace(/\D/g, ''));
  }

  function beginConfirmation() {
    if (canContinue) {
      Keyboard.dismiss();
      setStep('confirmation');
    }
  }

  function enterDemo() {
    setPhone('');
    setPhoneTouched(false);
    setTab(tabs[0]);
    setStep('tabs');
  }

  return (
    <SafeAreaProvider>
      <StatusBar barStyle="dark-content" />
      {step === 'tabs' ? (
        <SafeAreaView style={[styles.screen, {backgroundColor: profile.background}]}>
          <View style={styles.header}>
            <Text style={[styles.title, {color: profile.textColor}]}>{profile.displayName}</Text>
          </View>
          <View style={styles.content}>
            <Text accessibilityRole="header" style={[styles.title, {color: profile.textColor}]}>
              {tab.label}
            </Text>
            <Text style={styles.hint}>{tab.empty}</Text>
            {tab.label === 'Профиль' && (
              <Pressable accessibilityRole="button" onPress={() => setStep('phone')} style={styles.action}>
                <Text style={[styles.actionText, {color: profile.primary}]}>Выйти</Text>
              </Pressable>
            )}
          </View>
          <View accessibilityRole="tablist" style={styles.navigation}>
            {tabs.map(item => (
              <Pressable
                key={item.label}
                accessibilityRole="tab"
                accessibilityLabel={item.label}
                accessibilityState={{selected: tab === item}}
                onPress={() => setTab(item)}
                style={styles.tab}>
                <Image source={item.icon} style={[styles.tabIcon, tab === item && {tintColor: profile.primary}]} />
                <Text style={[styles.tabLabel, {color: tab === item ? profile.primary : profile.textColor}]}>
                  {item.label}
                </Text>
              </Pressable>
            ))}
          </View>
        </SafeAreaView>
      ) : (
        <SafeAreaView style={[styles.screen, {backgroundColor: profile.background}]}>
          <ScrollView
            bounces={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.loginContent}>
            <View style={[styles.brandBackground, {backgroundColor: profile.primary + '12'}]}>
              <Brand name={profile.displayName} />
            </View>
            <View style={[styles.sheet, {backgroundColor: profile.background}]}>
              <View style={styles.handle} importantForAccessibility="no" />
              <Text accessibilityRole="header" style={[styles.title, {color: profile.textColor}]}>
                {step === 'phone' ? 'Вход в профиль' : 'Подтверждение телефона'}
              </Text>
              {step === 'phone' ? (
                <>
                  <Text style={styles.hint}>Укажите телефон ниже, чтобы войти в профиль</Text>
                  <View style={[styles.phoneField, {
                    borderColor: phoneError ? '#A82735' : focused ? profile.primary : '#B7B0B1',
                  }]}>
                    <Text style={[styles.phonePrefix, {color: profile.textColor}]}>+7</Text>
                    <TextInput
                      accessibilityLabel="Номер телефона"
                      autoComplete="tel-national"
                      keyboardType="phone-pad"
                      maxLength={18}
                      onBlur={() => {
                        setFocused(false);
                        setPhoneTouched(true);
                      }}
                      onFocus={() => setFocused(true)}
                      onChangeText={updatePhone}
                      onSubmitEditing={beginConfirmation}
                      placeholder="(999) 000-00-00"
                      placeholderTextColor="#6B6A71"
                      returnKeyType="done"
                      style={[styles.phoneInput, {color: profile.textColor}]}
                      value={formatPhone(phone)}
                    />
                  </View>
                  {phoneError && (
                    <Text accessibilityLiveRegion="polite" style={styles.fieldError}>
                      Введите 10 цифр номера телефона после +7
                    </Text>
                  )}
                  <PrimaryButton label="Продолжить" color={profile.primary} disabled={!canContinue} onPress={beginConfirmation} />
                  <Text style={styles.note}>
                    {isDemo
                      ? 'Тестовый вход. Звонок и SMS не отправляются.'
                      : 'Вход станет доступен после подключения сервера.'}
                  </Text>
                </>
              ) : (
                <>
                  <Text style={styles.hint}>В тестовом профиле можно подтвердить вход без звонка и SMS.</Text>
                  <PrimaryButton label="Войти в тестовый профиль" color={profile.primary} onPress={enterDemo} />
                  <Pressable accessibilityRole="button" onPress={() => setStep('phone')} style={styles.action}>
                    <Text style={[styles.actionText, {color: profile.primary}]}>Изменить номер</Text>
                  </Pressable>
                </>
              )}
            </View>
          </ScrollView>
        </SafeAreaView>
      )}
    </SafeAreaProvider>
  );
}
