---
title: Add new types of data to your app
sidebar:
  order: 1
---

This guide shows you how to access and use new types of data in your app. It assumes that you have used the [app boilerplate](https://github.com/activitypods/app-boilerplate) repository introduced in the [Create Your First Social App](../create-your-first-social-app/) guide.

## What are shapes and shape trees ?

To create interoperable applications, we need to declare exactly what kind of data they will read or write, and we need to share this information in a public place so that the Pod provider can know when two applications want to access the same kind of data.

The [Solid Application Interoperability](https://solid.github.io/data-interoperability-panel/specification/) (SAI) specification recommends using shapes and shape trees to do this:

- A shape is a way to validate linked data against a set of conditions. It can also be used for filtering. For example, shapes can be used to find all projects on a storage. [SHACL](https://en.wikipedia.org/wiki/SHACL) is the W3C recommendation for describing shapes.

- A [shape tree](https://shapetrees.org/) allows shapes to be linked together: for example, a project can be automatically linked to some issues and documents, so that when a user shares a project with another user, the issues and documents are also shared.

:::note
In the current version of ActivityPods, shape trees are limited: they cannot reference other shapes. So in the example above, if you give an application access to all of your projects, you must also give it access to all of your issues and documents. But in the future, we will support more complex shape trees.
:::

So if you want your application to handle a new type of data, you either have to find an existing shape tree (which is probably used by another application), or you have to create your own shape tree.

## Finding existing shape trees

Shape trees must be located in a public URL, but they can be located anywhere on the web. To make it easier, we provide a shape repository for applications that need them.

Go to https://shapes.activitypods.org to find the shape trees that are already available, with the properties they describe and the applications that use them. For example, the shape tree for ActivityStreams events is https://shapes.activitypods.org/shapetrees/as/Event. If you open this URL in a browser, you will see a description of it. Applications receive this instead:

```turtle title="Event.ttl"
PREFIX : <>
PREFIX st: <http://www.w3.org/ns/shapetrees#>
PREFIX skos: <http://www.w3.org/2004/02/skos/core#>
PREFIX as: <https://www.w3.org/ns/activitystreams#>

:Event
  a st:ShapeTree ;
  st:expectsType st:Resource ;
  st:shape <../../shapes/as/Event> ;
  st:describesInstance as:name ;
  skos:prefLabel "Events"@en, "Evénements"@fr .
```

You can also search from the command line, with the `add` command [described below](#declaring-the-apps-access-needs).

If you have found a shape tree that meets your needs, you can skip directly to the [Declaring the app's access needs](#declaring-the-apps-access-needs) section. Otherwise, please read on.

## Creating new shape trees

We recommend that you run the shape repository locally and test your new shape tree with your application. When you are ready, you can [publish it](#publishing-your-shape-tree).

### Running the shape repository locally

```bash
git clone https://github.com/activitypods/shapes.git shapes
cd shapes
yarn install
yarn start
```

It is now available on http://localhost:30916. You can see an example shape tree on http://localhost:30916/shapetrees/as/Event

There is nothing to configure in the Pod provider or in your application. The shape trees of an application can come from several repositories: keep using the public one for the existing shape trees, and use your local repository only for the new ones.

### Adding your new shape tree

You are now ready to create your own shape and shape tree. Add it to a directory with the ontology prefix. For example, to create a shape for [FOAF projects](http://xmlns.com/foaf/spec/#term_Project), create a `Project.ttl` file in a new `/packages/shape-definitions/source/shapetrees/foaf` directory that looks like this:

```turtle title="Project.ttl" {4,6,9,10,11}
PREFIX : <>
PREFIX st: <http://www.w3.org/ns/shapetrees#>
PREFIX skos: <http://www.w3.org/2004/02/skos/core#>
PREFIX foaf: <http://xmlns.com/foaf/0.1/>

:Project
  a st:ShapeTree ;
  st:expectsType st:Resource ;
  st:shape <../../shapes/foaf/Project> ;
  st:describesInstance foaf:name ;
  skos:prefLabel "Projects"@en, "Projets"@fr .
```

Next create the actual shape by creating another `Project.ttl` file, that will be located in a new `/packages/shape-definitions/source/shapes/foaf` directory:

```turtle title="Project.ttl" {3,5,7}
PREFIX : <>
PREFIX sh: <http://www.w3.org/ns/shacl#>
PREFIX foaf: <http://xmlns.com/foaf/0.1/>

:Project
  a sh:NodeShape ;
  sh:targetClass foaf:Project .
```

You can add other constraints if you are familiar with [SHACL](https://fr.wikipedia.org/wiki/SHACL). Note, however, that the more constraints you add, the more difficult it may be for your application to interoperate with other applications. Currently, only the `sh:targetClass` is required.

Restart the shape repository. Your shape tree should be visible on http://localhost:30916/shapetrees/foaf/Project

## Declaring the app's access needs

Now that you have a shape tree for `foaf:Project` resources, your application must declare this access need. Run this command in the `frontend` directory:

```bash
npx app-manifest add http://localhost:30916/shapetrees/foaf/Project --write --required
```

It adds an entry to the `frontend/app-manifest.json` file. You can also edit this file by hand:

```json title="app-manifest.json" {5-8}
{
  "accessNeeds": {
    "@user": {
      "required": [
        {
          "shapeTreeUri": "http://localhost:30916/shapetrees/foaf/Project",
          "accessMode": ["acl:Read", "acl:Create", "acl:Update", "acl:Delete"]
        }
      ]
    }
  }
}
```

With these few lines, your application is requesting read and write access to every resource that matches the given shape tree.

If the shape tree is in the public repository, a short name is enough, such as `npx app-manifest add as/Note`. Without any name, the command lets you search among all the available shape trees. See the [reference documentation](/reference/frontend/app-manifest/#command-line) for the other commands.

You don't need to restart anything. When you reload the application, it will redirect you to an authorization screen, asking if you agree to grant the new access needs.

:::caution
If you created your own ontology, please have a look at the [Using your own ontology](#appendix-using-your-own-ontology) appendix below before accepting the new access needs.
:::

### Changing the access needs

Once your app is in production, your users are asked for their consent again when its access needs change:

| Change                                     | What the user sees                                 |
| ------------------------------------------ | -------------------------------------------------- |
| New required access need or special right  | The authorization screen, with only what is new    |
| New optional access need                   | The authorization screen, where they can refuse it |
| Access need or special right removed       | Nothing: the upgrade is done automatically         |
| Fewer access modes on an access need       | Nothing: the upgrade is done automatically         |
| Other changes, such as the name of the app | Nothing                                            |

The [`BackgroundChecks`](../../app-framework/frontend/auth-provider/) component does the check when the app is opened, then every two minutes and each time the user comes back to the tab.

:::caution
Your app doesn't get the new access until the user has accepted it, so it must handle the case of a user who hasn't upgraded yet.
:::

## Configuring the frontend

Congratulations, your application now has the right to read and write `foaf:Project` resources. So let's adapt the frontend to actually do it!

### Configure the data provider

First, tell the [data provider](../../app-framework/frontend/data-provider/) how to find the new resource. Edit the `frontend/src/config/providers.ts` file and add it to the `resources` object:

```ts title="providers.ts" {5-7}
export const resources = {
  events: {
    shapeTreeUri: 'https://shapes.activitypods.org/shapetrees/as/Event'
  },
  projects: {
    shapeTreeUri: 'http://localhost:30916/shapetrees/foaf/Project'
  }
  // ... other resources here
};
```

We recommend using the `shapeTreeUri` property, because it identifies the data more accurately than its type. The data provider will find where the projects are stored in the user's Pod, and what type to give to the new ones.

In the same file, add the prefix of the FOAF ontology to the JSON-LD context. This lets you write `foaf:name` instead of the full URI of the property:

```ts title="providers.ts" {5}
export const jsonContext = [
  'https://www.w3.org/ns/activitystreams',
  {
    apods: 'http://activitypods.org/ns/core#',
    foaf: 'http://xmlns.com/foaf/0.1/'
    // ... other prefixes here
  }
];
```

### Add the pages

Create a `projects` directory in `frontend/src/resources`, with a page to list the projects:

```tsx title="ProjectList.tsx"
import { CreateButton, List, useTable } from '@refinedev/antd';
import { Table } from 'antd';

const ProjectList = () => {
  const { tableProps } = useTable();
  return (
    <List headerButtons={<CreateButton />}>
      <Table {...tableProps} rowKey="id">
        <Table.Column dataIndex="foaf:name" title="Name" />
      </Table>
    </List>
  );
};

export default ProjectList;
```

And a page to create them:

```tsx title="ProjectCreate.tsx"
import { Create, useForm } from '@refinedev/antd';
import { Form, Input } from 'antd';

const ProjectCreate = () => {
  const { formProps, saveButtonProps } = useForm();
  return (
    <Create saveButtonProps={saveButtonProps}>
      <Form {...formProps} layout="vertical">
        <Form.Item label="Name" name="foaf:name" rules={[{ required: true }]}>
          <Input />
        </Form.Item>
      </Form>
    </Create>
  );
};

export default ProjectCreate;
```

[Refine](https://refine.dev/core/docs/) requires you to define "resources", which are the types of data that the application handles, and the routes of their pages. Declare them in the `frontend/src/App.tsx` file:

```tsx title="App.tsx" {2-3,10-14,22-25}
...
import ProjectList from './resources/projects/ProjectList';
import ProjectCreate from './resources/projects/ProjectCreate';

const App = () => (
  ...
  <Refine
    resources={[
      // ... other resources here
      {
        name: 'projects',
        list: '/projects',
        create: '/projects/create'
      }
    ]}
    ...
  >
    <Routes>
      ...
      <Route element={...}>
        ...
        <Route path="/projects">
          <Route index element={<ProjectList />} />
          <Route path="create" element={<ProjectCreate />} />
        </Route>
      </Route>
    </Routes>
  </Refine>
);
```

The resource `name` must match the key you used in the data provider's `resources`.

You should now be able to create projects at http://localhost:4000/projects. They will be stored in a dedicated container in your users' Pod.

:::note
You can also add pages to show or edit resources, like those of the events. See the [Refine documentation](https://refine.dev/core/docs/guides-concepts/general-concepts/) for more information, and the [Ant Design integration](https://refine.dev/core/docs/ui-integrations/ant-design/introduction/) for the available components.
:::

## Handling the data in the agent

If the agent must react when a project is created, updated or deleted, add a service to the `agent/src/services` directory, with the same shape tree:

```ts title="projects.service.ts"
import type { ServiceSchema } from 'moleculer';
import { PodResourcesHandlerMixin } from '@activitypods/agent';

const ProjectsService: ServiceSchema = {
  name: 'projects',
  mixins: [PodResourcesHandlerMixin],
  settings: {
    shapeTreeUri: 'http://localhost:30916/shapetrees/foaf/Project'
  },
  methods: {
    async onCreate(ctx, project, webId) {
      this.logger.info(`${webId} created the project ${project.id}`);
    }
  }
};

export default ProjectsService;
```

Stop `yarn dev` and launch it again, because new services are not detected automatically. When you create a project, the message will be displayed in the logs of the agent.

See [Reading and writing resources](../../app-framework/agent/reading-and-writing-resources/) to find what you can do in this service.

## Publishing your shape tree

A shape tree located on your machine only works with your local Pod provider. Before you [deploy your app](../deploy-your-app-to-production/), propose your shape and your shape tree to the public repository, by opening a pull request on [activitypods/shapes](https://github.com/activitypods/shapes).

Once they are published, replace `http://localhost:30916` with `https://shapes.activitypods.org` in:

- `frontend/app-manifest.json`
- `frontend/src/config/providers.ts`
- the services of the agent

For the Pod provider, this is a different shape tree. The projects you created during your tests will not be found any more, so we recommend starting over with a new user.

## Conclusion

That's it! This is just an introductory guide. Please have a look at the documentation of [Refine](https://refine.dev/core/docs/), of the [ActivityPods frontend packages](../../app-framework/frontend/introduction/) and of the [agent](../../app-framework/agent/introduction/) for more complete information about this subject. And don't hesitate to ask questions in [our Matrix space](https://matrix.to/#/#activitypods:matrix.org)!

## Appendix: Using your own ontology

In the example above, we used the [FOAF ontology](http://xmlns.com/foaf/spec/), which is well known. You may also create your own ontology. It needs a prefix, such as `myonto`, and a namespace, such as `https://www.myontology.com/ns/core#`.

The namespace should ideally be a dereferencable URL, with your ontology definition, but this is not required. Generally, it ends with a hash (`#`). In this example, if you define a class `myonto:Picture`, its full URI is `https://www.myontology.com/ns/core#Picture`.

The Pod provider currently requires all ontologies to have a known prefix. To find it, it uses the [prefix.cc](https://prefix.cc) database. So go to https://prefix.cc/myonto (or whatever prefix you decided to use) and add your ontology namespace. If the prefix is already used by another ontology, you should consider changing it to avoid conflicts.

Then add the prefix to the JSON-LD context of the frontend, [as we did for FOAF](#configure-the-data-provider).
