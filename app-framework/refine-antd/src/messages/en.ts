// Messages of the ActivityPods packages, to be merged with those of the app (see mergeMessages)
const englishMessages = {
  apods: {
    share: {
      button: 'Share'
    },
    groups: {
      join: 'Join',
      acceptInvitation: 'Accept the invitation',
      requestToJoin: 'Request to join',
      sendRequest: 'Send the request',
      requestMessage: 'A message for the admins (optional)',
      requestSent: 'Request sent',
      cancelRequest: 'Cancel your request to join?',
      cancelRequestOk: 'Cancel the request',
      keepRequest: 'Keep it',
      joined: 'You are now a member of the group'
    },
    login: {
      choosePodProvider: 'Choose the Pod provider that hosts your ActivityPods account',
      podProvidersNotLoaded: 'Unable to load the list of Pod providers',
      backToLogin: 'Back to login',
      sessionExpired: 'Your session is no longer valid. Please log in again.',
      logIn: 'Log in'
    },
    configure: {
      title: 'Configure the app',
      podProvider: 'Pod provider',
      storage: 'Collective Pod',
      settings: 'Settings',
      startOver: 'Start over',
      rejected: 'The registration of the app was rejected. You may choose another collective Pod.',
      podProviderIntro:
        'The data of this app will be stored in a collective Pod that you will own, on a Pod provider. Choose the Pod provider and log in with your account, or create one.',
      signup: 'Create an account',
      loggedInAs: 'Logged in as',
      storageIntro:
        'Now choose the collective Pod of the app on your Pod provider: one you already manage, or a new one, which you will own.',
      chooseStorage: 'Choose the collective Pod',
      switchAccount: 'Switch account',
      settingsIntro:
        'The app is registered on the collective Pod. Check its name and description, which the members will see.',
      icon: 'Icon',
      iconHelp: 'The one of the collective Pod, which can be changed in its public profile on the Pod provider.',
      noIcon: 'None',
      finish: 'Finish',
      notConfigured: 'This app is not configured yet'
    },
    access: {
      login: 'Log in to access the app.',
      canJoin: 'This app is reserved for the members of the group, which you can join freely.',
      canRequest:
        'This app is reserved for the members of the group. You can request to join it: an admin will review your request.',
      requested: 'Your request to join has been sent. You will have access to the app as soon as an admin accepts it.',
      invited: 'You are invited to join the group, which will give you access to the app.',
      closed:
        'This app is reserved for the members of the group, which can only be joined by invitation. Contact one of its admins.'
    },
    settings: {
      title: 'Settings',
      name: 'Name',
      description: 'Description'
    },
    error: {
      app_offline: 'The app backend is offline',
      app_not_listening: 'The app is not listening to {{uri}}',
      app_status_unavailable: 'Unable to check app status'
    }
  }
};

export default englishMessages;
