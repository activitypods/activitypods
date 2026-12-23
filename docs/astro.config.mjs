import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';
import mermaid from 'astro-mermaid';

// https://astro.build/config
export default defineConfig({
  site: 'https://docs.activitypods.org',
  redirects: {
    '/guides/create-an-app-without-a-backend': '/reference/frontend/app-manifest',
    '/app-framework/backend/introduction': '/app-framework/agent/introduction',
    '/app-framework/backend/application-registration': '/app-framework/agent/introduction',
    '/app-framework/backend/reading-and-writing-resources': '/app-framework/agent/reading-and-writing-resources',
    '/app-framework/backend/listening-to-inbox-and-outbox': '/app-framework/agent/listening-to-inbox-and-outbox',
    '/app-framework/backend/posting-as-the-user': '/app-framework/agent/posting-as-the-user',
    '/app-framework/backend/handling-collections': '/app-framework/agent/reading-and-writing-resources',
    '/app-framework/backend/handling-permissions': '/reference/agent/pod-permissions-service',
    '/app-framework/backend/sending-notifications': '/app-framework/agent/sending-notifications',
    '/reference/backend/agent': '/reference/agent/agent',
    '/reference/backend/pod-activities-watcher-service': '/reference/agent/pod-watcher-service',
    '/reference/backend/pod-collections-service': '/reference/agent/pod-collections-service',
    '/reference/backend/pod-notification-service': '/reference/agent/pod-notifications-service',
    '/reference/backend/pod-outbox-service': '/reference/agent/pod-outbox-service',
    '/reference/backend/pod-resources-service': '/reference/agent/pod-resources-service',
    '/reference/backend/pod-permissions-service': '/reference/agent/pod-permissions-service',
    '/reference/backend/pod-wac-groups-service': '/reference/agent/pod-wac-groups-service'
  },

  integrations: [
    // Must be before Starlight, otherwise mermaid code blocks are handled by Expressive Code
    mermaid(),
    starlight({
      title: 'Docs',
      logo: {
        src: './src/assets/full-logo.png'
      },
      customCss: ['@fontsource/pt-sans/400.css', '@fontsource/pt-sans/700.css', './src/styles/custom.css'],
      editLink: {
        baseUrl: 'https://github.com/assemblee-virtuelle/activitypods/edit/master/docs/'
      },
      social: {
        github: 'https://github.com/assemblee-virtuelle/activitypods',
        mastodon: 'https://fosstodon.org/@activitypods',
        matrix: 'https://matrix.to/#/#activitypods:matrix.org'
      },
      sidebar: [
        {
          label: 'Key concepts',
          link: '/key-concepts/'
        },
        {
          label: 'Guides',
          autogenerate: { directory: 'guides' }
        },
        {
          label: 'App framework',
          items: [
            {
              label: 'Frontend',
              autogenerate: { directory: 'app-framework/frontend' }
            },
            {
              label: 'Contacts and sharing',
              link: '/app-framework/contacts-and-sharing/'
            },
            {
              label: 'Agent (backend)',
              autogenerate: { directory: 'app-framework/agent' }
            }
          ]
        },
        {
          label: 'Pods architecture',
          autogenerate: { directory: 'architecture' }
        },
        {
          label: 'Reference',
          items: [
            {
              label: 'Frontend',
              autogenerate: { directory: 'reference/frontend' }
            },
            {
              label: 'Agent (backend)',
              autogenerate: { directory: 'reference/agent' }
            }
          ]
        }
      ],
      components: {
        Hero: './src/components/Hero.astro'
      }
    })
  ]
});
