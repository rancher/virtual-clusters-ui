import HomePagePo from '@rancher/cypress/e2e/po/pages/home.po';
import ClusterManagerListPagePo from '@rancher/cypress/e2e/po/pages/cluster-manager/cluster-manager-list.po';

import CruK3kPo from '../../po/provisioning/cru-k3k.po';
import SecretMountsPo from '../../po/provisioning/secret-mounts.po';
import { HOST_CLUSTER, openCreateForm } from '../../utils/provisioning';
import {
  clusterIdByName, createVirtualClusterStub, deleteResource, k3kIsInstalled, loginAsAdmin, uninstallK3k, waitForResource,
  K3K_MODE_ANNOTATION, K3K_NAMESPACE_ANNOTATION, PARENT_CLUSTER_ANNOTATION
} from '../../utils/rancher-api';

const ADVANCED_SECTION = 'Advanced';
const CLUSTER_NAMESPACE = 'fleet-default';
const NAMESPACE_A = 'e2e-secret-mounts-a';
const NAMESPACE_B = 'e2e-secret-mounts-b';
const SECRETS = ['registries-config', 'ca-bundle', 'addons'];
const PLACEHOLDER_TITLE = 'Select a secret...';

// the host namespace and secret lists are replaced, so no namespace or secret has to exist on the host
//   
function stubHostLists(secrets: Record<string, any> = {
  body: {
    type: 'collection',
    data: SECRETS.map((name) => ({
      id: name, type: 'secret', metadata: { name }
    }))
  }
}) {
  cy.intercept({ method: 'GET', pathname: /^\/k8s\/clusters\/[^/]+\/v1\/namespaces?$/ }, {
    body: {
      type: 'collection',
      data: [NAMESPACE_A, NAMESPACE_B].map((name) => ({
        id: name, type: 'namespace', metadata: { name, labels: {} }
      }))
    }
  }).as('namespaces');
  cy.intercept({ method: 'GET', pathname: /^\/k8s\/clusters\/[^/]+\/v1\/secrets\/[^/]+$/ }, secrets).as('secrets');
}

describe('secret mounts', { tags: ['@adminUser'] }, () => {
  let hostClusterId = '';
  let removeK3k = false;

  before(() => {
    loginAsAdmin();

    clusterIdByName(HOST_CLUSTER).then((id) => {
      hostClusterId = id;

      k3kIsInstalled(id).then((installed) => {
        removeK3k = !installed;
      });
      cy.installK3k(id);
    });
  });

  beforeEach(() => {
    loginAsAdmin();
  });

  function openSecretMounts(namespace = NAMESPACE_A): { cruK3k: CruK3kPo, mounts: SecretMountsPo } {
    const cruK3k = openCreateForm();

    cruK3k.selectHostCluster(HOST_CLUSTER);
    cruK3k.ensureNoPolicy();
    cruK3k.selectTargetNamespace(namespace);
    cruK3k.expandSection(ADVANCED_SECTION);

    return { cruK3k, mounts: cruK3k.secretMounts() };
  }

  describe('on create', () => {
    beforeEach(() => {
      stubHostLists();
    });

    it('lists the secrets of the target namespace', () => {
      const { mounts } = openSecretMounts();

      cy.wait('@secrets').its('request.url').should('match', new RegExp(`/secrets/${ NAMESPACE_A }$`));

      mounts.add();
      mounts.mount(0).secretSelect().toggle();
      mounts.mount(0).secretSelect().getOptionsAsStrings().should('deep.equal', SECRETS);
    });

    it('shows the error when the secrets cannot be loaded', () => {
      stubHostLists({
        statusCode: 500,
        body:       {
          type: 'error', status: 500, message: 'e2e: secrets unavailable'
        }
      });

      const { mounts } = openSecretMounts();

      mounts.errorBanner().self().should('be.visible').and('contain', 'e2e: secrets unavailable');
    });

    it('adds an expanded mount for server and agent pods', () => {
      const { mounts } = openSecretMounts();

      mounts.counter().should('contain', '0');
      mounts.add();

      mounts.mount(0).checkExpanded();
      mounts.mount(0).title().should('contain', PLACEHOLDER_TITLE);
      mounts.mount(0).role().isChecked(0);
      mounts.counter().should('contain', '0');
    });

    it('titles a mount with its secret and the last segment of its mount path', () => {
      const { mounts } = openSecretMounts();

      mounts.add();
      mounts.mount(0).selectSecret('registries-config');
      mounts.mount(0).mountPath().set('/etc/rancher/k3s/registries.yaml');
      mounts.mount(0).title().should('contain', 'registries-config').and('contain', '/registries.yaml')
        .and('not.contain', '/etc/rancher');

      mounts.mount(0).mountPath().set('/etc/certs/');
      mounts.mount(0).title().should('contain', '/certs/');
    });

    it('counts only the mounts that have a secret', () => {
      const { mounts } = openSecretMounts();

      mounts.add();
      mounts.add();
      mounts.mount(0).mountPath().set('/etc/no-secret');
      mounts.mount(1).selectSecret('ca-bundle');

      mounts.counter().should('contain', '1');
    });

    it('removes a mount', () => {
      const { mounts } = openSecretMounts();

      mounts.add();
      mounts.add();
      mounts.mount(0).mountPath().set('/etc/first');
      mounts.mount(1).mountPath().set('/etc/second');

      mounts.mount(0).removeButton().click();

      mounts.mounts().should('have.length', 1);
      mounts.mount(0).mountPath().value().should('eq', '/etc/second');
    });

    it('clears the mounts when the target namespace changes', () => {
      const { cruK3k, mounts } = openSecretMounts();

      cy.wait('@secrets');
      mounts.add();
      mounts.mount(0).selectSecret('addons');
      mounts.counter().should('contain', '1');

      cruK3k.selectTargetNamespace(NAMESPACE_B);

      cy.wait('@secrets').its('request.url').should('match', new RegExp(`/secrets/${ NAMESPACE_B }$`));
      mounts.mounts().should('not.exist');
      mounts.counter().should('contain', '0');
    });

    describe('saving', () => {
      // the k3k cluster is rejected so nothing is created on the host
      //   
      function saveAndCaptureK3kCluster(cruK3k: CruK3kPo): Cypress.Chainable<any> {
        cy.intercept({ method: 'POST', pathname: `/k8s/clusters/${ hostClusterId }/v1/k3k.io.clusters` }, {
          statusCode: 500,
          body:       {
            type: 'error', status: 500, message: 'e2e: k3k cluster rejected'
          }
        }).as('createK3kCluster');

        cruK3k.save().click();

        return cy.wait('@createK3kCluster').its('request.body');
      }

      it('saves the secret mounts in the k3k cluster without the empty ones', () => {
        const { cruK3k, mounts } = openSecretMounts();

        cruK3k.nameNsDescription().name().set('e2e-secret-mounts-save');

        mounts.add();
        mounts.add();
        mounts.add();

        mounts.mount(0).selectSecret('registries-config');
        mounts.mount(0).mountPath().set('/etc/rancher/k3s/registries.yaml');
        mounts.mount(0).subPath().set('registries.yaml');
        mounts.mount(0).selectRole('server');

        mounts.mount(2).mountPath().set('/opt/addons');
        mounts.mount(2).selectRole('agent');

        saveAndCaptureK3kCluster(cruK3k).its('spec.secretMounts').should('deep.equal', [
          {
            secretName: 'registries-config', mountPath: '/etc/rancher/k3s/registries.yaml', subPath: 'registries.yaml', role: 'server'
          },
          {
            secretName: '', mountPath: '/opt/addons', role: 'agent'
          },
        ]);
      });

      it('leaves secret mounts out of the k3k cluster when every mount is empty', () => {
        const { cruK3k, mounts } = openSecretMounts();

        cruK3k.nameNsDescription().name().set('e2e-secret-mounts-empty');
        mounts.add();

        saveAndCaptureK3kCluster(cruK3k).its('spec').should('not.have.property', 'secretMounts');
      });
    });
  });

  // the provisioning cluster is a stub and the k3k cluster behind it is replaced by a fixture
  //   
  describe('on edit', () => {
    const SAVED_MOUNTS = [
      {
        secretName: 'registries-config', mountPath: '/etc/rancher/k3s/registries.yaml', role: 'all'
      },
      {
        secretName: 'ca-bundle', mountPath: '/etc/ssl/ca.crt', subPath: 'ca.crt', role: 'server'
      },
    ];

    let clusterName = '';

    before(() => {
      loginAsAdmin();

      cy.createE2EResourceName('vc-mounts-edit').then((name: string) => {
        clusterName = name;

        createVirtualClusterStub(name, CLUSTER_NAMESPACE, {
          [K3K_MODE_ANNOTATION]:       'shared',
          [PARENT_CLUSTER_ANNOTATION]: hostClusterId,
          [K3K_NAMESPACE_ANNOTATION]:  NAMESPACE_A,
        });

        waitForResource('v1', `provisioning.cattle.io.clusters/${ CLUSTER_NAMESPACE }`, name, (resp) => !!resp.body?.status?.clusterName)
          .should('eq', true);
      });
    });

    beforeEach(() => {
      stubHostLists();
      cy.intercept({ method: 'GET', pathname: `/k8s/clusters/${ hostClusterId }/v1/k3k.io.clusters/${ NAMESPACE_A }/${ clusterName }` }, {
        body: {
          id:         `${ NAMESPACE_A }/${ clusterName }`,
          type:       'k3k.io.cluster',
          apiVersion: 'k3k.io/v1beta1',
          kind:       'Cluster',
          metadata:   { name: clusterName, namespace: NAMESPACE_A },
          spec:       {
            mode:         'shared',
            agents:       0,
            servers:      1,
            persistence:  { type: 'dynamic', storageRequestSize: '5Gi' },
            nodeSelector: {},
            sync:         { storageClasses: { enabled: true } },
            secretMounts: SAVED_MOUNTS,
          },
        }
      }).as('k3kCluster');
    });

    function openEditForm(): SecretMountsPo {
      const clusterList = new ClusterManagerListPagePo();

      HomePagePo.goTo();
      ClusterManagerListPagePo.navTo();
      clusterList.waitForPage();
      clusterList.sortableTable().checkLoadingIndicatorNotVisible();
      clusterList.editCluster(clusterName);
      cy.wait('@k3kCluster');

      const cruK3k = new CruK3kPo();

      cruK3k.expandSection(ADVANCED_SECTION);

      return cruK3k.secretMounts();
    }

    it('collapses the saved mounts and expands a new one', () => {
      const mounts = openEditForm();

      mounts.mounts().should('have.length', SAVED_MOUNTS.length);
      mounts.mount(0).title().should('contain', 'registries-config').and('contain', '/registries.yaml');
      mounts.mount(0).toggleButton().should('have.attr', 'aria-expanded', 'false');
      mounts.mount(1).toggleButton().should('have.attr', 'aria-expanded', 'false');
      mounts.counter().should('contain', `${ SAVED_MOUNTS.length }`);

      mounts.add();
      mounts.mount(2).checkExpanded();
    });

    it('keeps a saved mount collapsed after the mount before it is removed', () => {
      const mounts = openEditForm();

      mounts.mount(0).removeButton().click();

      mounts.mounts().should('have.length', 1);
      mounts.mount(0).title().should('contain', 'ca-bundle');
      mounts.mount(0).toggleButton().should('have.attr', 'aria-expanded', 'false');

      mounts.add();
      mounts.mount(1).checkExpanded();
    });

    it('offers the secrets of the target namespace', () => {
      const mounts = openEditForm();

      mounts.mount(0).expand();
      mounts.mount(0).secretSelect().toggle();
      mounts.mount(0).secretSelect().getOptionsAsStrings().should('deep.equal', SECRETS);
    });

    // the k3k cluster is a fixture, so its update is answered here
    //   
    it('saves a secret selected for a saved mount', () => {
      cy.intercept({ method: 'PUT', pathname: `/k8s/clusters/${ hostClusterId }/v1/k3k.io.clusters/${ NAMESPACE_A }/${ clusterName }` }, (req) => {
        req.reply({ statusCode: 200, body: req.body });
      }).as('saveK3kCluster');

      const mounts = openEditForm();

      mounts.mount(0).expand();
      mounts.mount(0).selectSecret('addons');
      mounts.mount(0).title().should('contain', 'addons');

      new CruK3kPo().save().click();

      cy.wait('@saveK3kCluster').its('request.body.spec.secretMounts').should((saved: any[]) => {
        expect(saved).to.have.length(SAVED_MOUNTS.length);
        expect(saved[0]).to.include({ secretName: 'addons', mountPath: SAVED_MOUNTS[0].mountPath });
        expect(saved[1]).to.deep.equal(SAVED_MOUNTS[1]);
      });
    });

    after('clean up', () => {
      if (clusterName) {
        deleteResource('v1', `provisioning.cattle.io.clusters/${ CLUSTER_NAMESPACE }`, clusterName);
      }
    });
  });

  after('clean up', () => {
    if (hostClusterId && removeK3k) {
      uninstallK3k(hostClusterId);
    }
  });
});
