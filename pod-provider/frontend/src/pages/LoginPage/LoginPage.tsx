import React, { useCallback, useEffect, useState } from 'react';
import urlJoin from 'url-join';
import { useAuthProvider, useDataProvider, useGetIdentity } from 'react-admin';
import { useSearchParams } from 'react-router-dom';
import Header from '../../common/Header';
import LoginScreen from './LoginScreen';
import SignupScreen from './SignupScreen';
import ResetPasswordScreen from './ResetPasswordScreen';
import NewPasswordScreen from './NewPasswordScreen';
import { isPath, isURL } from '../../utils';

const MODES = ['signup', 'reset_password', 'new_password'];

const LoginPage = () => {
  const dataProvider = useDataProvider();
  const authProvider = useAuthProvider();
  const [searchParams] = useSearchParams();
  const { data: identity, isLoading } = useGetIdentity();
  // Checked only once: the screens below also load the identity, which would refetch it in a loop
  const [isChecked, setIsChecked] = useState(false);
  const interactionId = searchParams.get('interaction_id');
  const redirect = searchParams.get('redirect');
  const redirectTo = isURL(redirect) || isPath(redirect) ? redirect! : '/';
  const mode = MODES.find(m => searchParams.has(m)) || 'login';

  // Keep the OIDC params when switching between login and signup
  const linkTo = useCallback(
    (newMode: string) => {
      const params = new URLSearchParams(searchParams);
      MODES.forEach(m => params.delete(m));
      params.delete('token');
      if (newMode !== 'login') params.set(newMode, 'true');
      return `/login?${params.toString()}`;
    },
    [searchParams]
  );

  const finishInteraction = useCallback(async () => {
    if (interactionId) {
      await dataProvider.fetch(urlJoin(CONFIG.BACKEND_URL, '.oidc/login-completed'), {
        method: 'POST',
        body: JSON.stringify({ interactionId }),
        headers: new Headers({ 'Content-Type': 'application/json' })
      });
    }
  }, [interactionId, dataProvider]);

  const onLogin = useCallback(async () => {
    await finishInteraction();
    // Accounts created before the one-screen signup may have no given name yet
    const identity = await authProvider?.getIdentity?.();
    if (identity?.profileData?.id && !identity.profileData['vcard:given-name']) {
      window.location.href = `/initialize?redirect=${encodeURIComponent(redirectTo)}`;
    } else {
      window.location.href = redirectTo;
    }
  }, [finishInteraction, authProvider, redirectTo]);

  const onSignup = useCallback(async () => {
    await finishInteraction();
    window.location.href = redirectTo;
  }, [finishInteraction, redirectTo]);

  // Users already logged in go directly to the redirect URL
  useEffect(() => {
    if (isLoading || isChecked) return;
    setIsChecked(true);
    if (mode === 'login' && identity?.id) onLogin();
  }, [identity, isLoading, isChecked, mode, onLogin]);

  if (!isChecked || (mode === 'login' && identity?.id)) return null;

  if (mode === 'signup') {
    return (
      <>
        <Header title="app.titles.signup" />
        <SignupScreen onSignup={onSignup} loginLink={linkTo('login')} />
      </>
    );
  }

  return (
    <>
      <Header title="app.titles.login" />
      {mode === 'reset_password' && <ResetPasswordScreen loginLink={linkTo('login')} />}
      {mode === 'new_password' && <NewPasswordScreen onLogin={onLogin} resetPasswordLink={linkTo('reset_password')} />}
      {mode === 'login' && (
        <LoginScreen onLogin={onLogin} signupLink={linkTo('signup')} resetPasswordLink={linkTo('reset_password')} />
      )}
    </>
  );
};

export default LoginPage;
