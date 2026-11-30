const EMITTER_NAME =
  '{{#if emitterProfile.vcard:given-name}}{{{emitterProfile.vcard:given-name}}}{{else}}{{{emitter.preferredUsername}}}{{/if}}';

const CONTACT_REQUEST_MAPPING = {
  title: {
    // Allow to override the title by setting a summary to the activity
    en: `{{#if activity.summary}}{{activity.summary}}{{else}}${EMITTER_NAME} would like to connect with you{{/if}}`,
    fr: `{{#if activity.summary}}{{activity.summary}}{{else}}${EMITTER_NAME} souhaiterait se connecter avec vous{{/if}}`
  },
  content: `{{activity.content}}`,
  actions: [
    {
      caption: {
        en: 'View',
        fr: 'Voir'
      },
      link: '/network/{{encodeUri emitter.id}}'
    }
  ]
};

const AUTO_ACCEPTED_CONTACT_REQUEST_MAPPING = {
  title: {
    en: `${EMITTER_NAME} accepted your contact request by invite link.`,
    fr: `${EMITTER_NAME} a accepté votre demande de contact donnée par lien d'invitation.`
  },
  content: {
    en: `You're now connected with ${EMITTER_NAME}.`,
    fr: `Vous êtes maintenant connectés à ${EMITTER_NAME}.`
  },
  actions: [
    {
      caption: {
        en: 'View',
        fr: 'Voir'
      },
      link: '/network/{{encodeUri emitter.id}}'
    }
  ]
};

const ACCEPT_CONTACT_REQUEST_MAPPING = {
  title: {
    en: `${EMITTER_NAME} is now part of your network`,
    fr: `${EMITTER_NAME} fait maintenant partie de votre réseau`
  },
  content: {
    en: `${EMITTER_NAME} has accepted your contact request`,
    fr: `${EMITTER_NAME} a accepté votre demande de mise en relation`
  },
  actions: [
    {
      caption: {
        en: 'View',
        fr: 'Voir'
      },
      link: '/network/{{encodeUri emitter.id}}'
    }
  ]
};

export { CONTACT_REQUEST_MAPPING, ACCEPT_CONTACT_REQUEST_MAPPING, AUTO_ACCEPTED_CONTACT_REQUEST_MAPPING };
