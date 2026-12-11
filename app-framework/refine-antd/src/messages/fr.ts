import type englishMessages from './en';

const frenchMessages: typeof englishMessages = {
  apods: {
    share: {
      button: 'Partager'
    },
    groups: {
      join: 'Rejoindre',
      acceptInvitation: "Accepter l'invitation",
      requestToJoin: 'Demander à rejoindre',
      sendRequest: 'Envoyer la demande',
      requestMessage: 'Un message pour les administrateurs (facultatif)',
      requestSent: 'Demande envoyée',
      cancelRequest: "Annuler votre demande d'adhésion ?",
      cancelRequestOk: 'Annuler la demande',
      keepRequest: 'La garder',
      joined: 'Vous êtes maintenant membre du groupe'
    },
    login: {
      choosePodProvider: "Choisissez l'hébergeur de votre porte-données",
      podProvidersNotLoaded: 'Impossible de charger la liste des hébergeurs',
      backToLogin: 'Retour à la connexion',
      sessionExpired: "Votre session n'est plus valide. Reconnectez-vous.",
      logIn: 'Se connecter'
    },
    configure: {
      title: "Configurer l'application",
      podProvider: 'Hébergeur',
      storage: 'Porte-données',
      settings: 'Paramètres',
      startOver: 'Recommencer',
      rejected: "L'enregistrement de l'application a été refusé. Vous pouvez choisir un autre porte-données.",
      podProviderIntro:
        "Les données de cette application seront stockées dans un porte-données collectif dont vous serez propriétaire, chez un hébergeur. Choisissez l'hébergeur et connectez-vous avec votre compte, ou créez-en un.",
      signup: 'Créer un compte',
      loggedInAs: 'Connecté en tant que',
      storageIntro:
        "Choisissez maintenant le porte-données de l'application chez votre hébergeur : un porte-données collectif que vous gérez déjà, ou un nouveau, dont vous serez le propriétaire.",
      chooseStorage: 'Choisir le porte-données',
      switchAccount: 'Changer de compte',
      settingsIntro:
        "L'application est enregistrée sur le porte-données. Vérifiez son nom et sa description, que les membres verront.",
      icon: 'Icône',
      iconHelp: "Celle du porte-données, modifiable dans son profil public chez l'hébergeur.",
      noIcon: 'Aucune',
      finish: 'Terminer',
      notConfigured: "Cette application n'est pas encore configurée"
    },
    access: {
      login: "Connectez-vous pour accéder à l'application.",
      canJoin: 'Cette application est réservée aux membres du groupe, que vous pouvez rejoindre librement.',
      canRequest:
        'Cette application est réservée aux membres du groupe. Vous pouvez demander à le rejoindre : un admin validera votre demande.',
      requested:
        "Votre demande d'adhésion a été envoyée. Vous aurez accès à l'application dès qu'un admin l'aura acceptée.",
      invited: "Vous êtes invité à rejoindre le groupe, ce qui vous donnera accès à l'application.",
      closed:
        "Cette application est réservée aux membres du groupe, qui ne peut être rejoint que sur invitation. Contactez l'un de ses admins."
    },
    settings: {
      title: 'Paramètres',
      name: 'Nom',
      description: 'Description'
    },
    error: {
      app_offline: "L'application est hors ligne",
      app_not_listening: "L'application n'écoute pas {{uri}}",
      app_status_unavailable: "Impossible de vérifier le statut de l'application"
    }
  }
};

export default frenchMessages;
