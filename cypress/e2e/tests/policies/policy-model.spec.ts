import ClusterDashboardPagePo from '@rancher/cypress/e2e/po/pages/explorer/cluster-dashboard.po';
import ProductNavPo from '@rancher/cypress/e2e/po/side-bars/product-side-nav.po';
import PromptRemove from '@rancher/cypress/e2e/po/prompts/promptRemove.po';

import VirtualClustersPolicyListPagePo from '../../po/policies/virtual-clusters-policy-list.po';
import { NAV_LABEL } from '../../po/virtual-clusters-landing.po';
import { HOST_CLUSTER } from '../../utils/provisioning';
import {
  clusterIdByName, createNamespace, createProject, createVirtualClusterPolicy, deleteResource, k3kIsInstalled, loginAsAdmin,
  rancherVersion, uninstallK3k, K3K_CLUSTER_TYPE, K3K_POLICY_TYPE
} from '../../utils/rancher-api';

const PARTIALLY_ASSIGNED = 'Policy couldn\'t be applied to some namespaces.';
const MANAGE_ACTIONS = ['Edit Config', 'Edit YAML', 'Clone', 'Delete'];

// the products and the policy model read RancherPrime once, when the app loads
// so the response is replaced before the first page of the test loads
function spoofRancherPrime(prime: boolean) {
  cy.intercept({ method: 'GET', pathname: '/rancherversion' }, (req) => {
    req.continue((res) => {
      const body = typeof res.body === 'string' ? JSON.parse(res.body) : res.body;

      res.send({ ...body, RancherPrime: `${ prime }` });
    });
  });
}

function menuItemLabels($items: JQuery<HTMLElement>): string[] { // eslint-disable-line no-undef
  return Cypress.$.makeArray($items).map((el) => el.textContent?.trim() || '');
}

describe('virtual cluster policy model', { tags: ['@adminUser'] }, () => {
  let hostClusterId = '';
  let removeK3k = false;
  let root = '';
  const projects: string[] = [];
  const namespaces: string[] = [];
  const policies = {
    assigned:  '',
    single:    '',
    partial:   '',
    unused:    '',
    noProject: '',
  };

  before(() => {
    loginAsAdmin();

    clusterIdByName(HOST_CLUSTER).then((id) => {
      hostClusterId = id;

      k3kIsInstalled(id).then((installed) => {
        removeK3k = !installed;
      });
      cy.installK3k(id);

      cy.createE2EResourceName('pm').then((name: string) => {
        root = name;
        policies.assigned = `${ root }-assigned`;
        policies.single = `${ root }-single`;
        policies.partial = `${ root }-partial`;
        policies.unused = `${ root }-unused`;
        policies.noProject = `${ root }-no-project`;

        createProject(id, `${ root }-p1`).then((p1) => {
          projects.push(p1);
          namespaces.push(`${ root }-p1-a`, `${ root }-p1-b`);
          createNamespace(id, `${ root }-p1-a`, p1, policies.assigned);
          createNamespace(id, `${ root }-p1-b`, p1, policies.assigned);
          createVirtualClusterPolicy(id, policies.assigned, p1);
        });

        createProject(id, `${ root }-p2`).then((p2) => {
          projects.push(p2);
          namespaces.push(`${ root }-p2-a`);
          createNamespace(id, `${ root }-p2-a`, p2, policies.single);
          createVirtualClusterPolicy(id, policies.single, p2);
        });

        createProject(id, `${ root }-p3`).then((p3) => {
          projects.push(p3);
          namespaces.push(`${ root }-p3-a`);
          createNamespace(id, `${ root }-p3-a`, p3);
          createVirtualClusterPolicy(id, policies.partial, p3);
        });

        createVirtualClusterPolicy(id, policies.unused, []);
        createVirtualClusterPolicy(id, policies.noProject, `${ id }:p-e2e-missing`);
      });
    });
  });

  beforeEach(() => {
    loginAsAdmin();
  });

  function openPolicyList(): VirtualClustersPolicyListPagePo {
    const list = new VirtualClustersPolicyListPagePo(hostClusterId);

    VirtualClustersPolicyListPagePo.navTo(hostClusterId);
    list.waitForList();

    return list;
  }

  describe('with rancher prime', () => {
    before(() => {
      rancherVersion().its('RancherPrime').should('match', /^true$/i);
    });

    it('offers to create a policy', () => {
      openPolicyList().masthead().createButton().should('be.visible');
    });

    it('offers to edit, clone and delete a policy', () => {
      const menu = openPolicyList().resourceTable().sortableTable().rowActionMenuOpen(policies.unused);

      menu.self().find('[dropdown-menu-item]').should(($items) => {
        expect(menuItemLabels($items)).to.include.members(MANAGE_ACTIONS);
      });
    });
  });

  // the explorer product lists the policy type, because the virtualclusters product is not registered
  describe('without rancher prime', () => {
    beforeEach(() => {
      spoofRancherPrime(false);
      loginAsAdmin();
    });

    it('does not add the virtual clusters product', () => {
      ClusterDashboardPagePo.goTo(hostClusterId);
      new ClusterDashboardPagePo(hostClusterId).waitForPage();

      new ProductNavPo().self().should('exist').contains('.accordion.has-children', NAV_LABEL)
        .should('not.exist');
    });

    it('does not offer to create a policy', () => {
      const list = new VirtualClustersPolicyListPagePo(hostClusterId, 'explorer');

      VirtualClustersPolicyListPagePo.goTo(hostClusterId, 'explorer');
      list.waitForList();

      list.resourceTable().sortableTable().rowWithName(policies.unused).self()
        .should('exist');
      list.masthead().createButton().should('not.exist');
      list.masthead().self().find('[data-testid="masthead-create-yaml"]').should('not.exist');
    });

    it('does not offer to edit, clone or delete a policy', () => {
      const list = new VirtualClustersPolicyListPagePo(hostClusterId, 'explorer');

      VirtualClustersPolicyListPagePo.goTo(hostClusterId, 'explorer');
      list.waitForList();

      const menu = list.resourceTable().sortableTable().rowActionMenuOpen(policies.unused);

      menu.self().find('[dropdown-menu-item]').should(($items) => {
        const labels = menuItemLabels($items);

        MANAGE_ACTIONS.forEach((action) => expect(labels).not.to.include(action));
      });
    });
  });

  // virtual cluster counts are replaced, so no k3k cluster has to run on the host
  // the count for a namespace outside the policy's projects must not be added
  describe('delete prompt', () => {
    const REMOVE_WARNING = '[data-testid="k3k-policy-remove-warning"]';

    beforeEach(() => {
      cy.intercept({ method: 'GET', pathname: new RegExp(`^/k8s/clusters/${ hostClusterId }/v1/counts(/count)?$`) }, (req) => {
        req.continue((res) => {
          const count = res.body?.data?.[0] || res.body;

          if (count?.counts) {
            count.counts[K3K_CLUSTER_TYPE] = {
              summary:    { count: 9 },
              namespaces: {
                [`${ root }-p1-a`]: { count: 2 },
                [`${ root }-p1-b`]: { count: 1 },
                [`${ root }-p2-a`]: { count: 1 },
                'e2e-unassigned':   { count: 5 },
              }
            };
          }
        });
      });
    });

    function openDeletePrompt(name: string): PromptRemove {
      openPolicyList().resourceTable().sortableTable().rowActionMenuOpen(name)
        .getMenuItem('Delete')
        .click();

      return new PromptRemove();
    }

    it('warns how many virtual clusters the policy applies to', () => {
      const prompt = openDeletePrompt(policies.assigned);

      prompt.self().find(REMOVE_WARNING).should('contain', 'This policy is currently applied to 3 virtual clusters.');
      prompt.cancel();
    });

    it('warns about the one virtual cluster the policy applies to', () => {
      const prompt = openDeletePrompt(policies.single);

      prompt.self().find(REMOVE_WARNING).should('contain', 'This policy is currently applied to one virtual cluster.');
      prompt.cancel();
    });

    it('does not warn when the policy applies to no virtual cluster', () => {
      const prompt = openDeletePrompt(policies.unused);

      prompt.self().should('contain', policies.unused);
      prompt.self().find(REMOVE_WARNING).should('not.exist');
      prompt.cancel();
    });

    it('adds up the virtual clusters of every selected policy', () => {
      const list = openPolicyList();

      // ResourceTablePo wraps a chainable, so a new table is needed for each command chain
      //
      list.resourceTable().sortableTable().rowSelectCtlWithName(policies.assigned).set();
      list.resourceTable().sortableTable().rowSelectCtlWithName(policies.single).set();
      list.resourceTable().sortableTable().deleteButton().click();

      const prompt = new PromptRemove();

      prompt.self().find(REMOVE_WARNING).should('contain', 'The selected policies are currently applied to 4 virtual clusters.');
      prompt.cancel();
    });
  });

  describe('state', () => {
    it('describes a policy whose projects have namespaces without the policy, without an error badge', () => {
      const list = openPolicyList();

      list.stateDescription(policies.partial).should('contain', PARTIALLY_ASSIGNED);
      list.resourceTable().sortableTable().rowElementWithName(policies.partial).find('.badge-state')
        .should('not.have.class', 'bg-error');
    });

    it('does not describe a policy assigned to a project that does not exist', () => {
      const list = openPolicyList();

      list.resourceTable().sortableTable().rowElementWithName(policies.noProject).should('exist');
      list.stateDescription(policies.noProject).should('not.exist');
    });
  });

  after('remove the policies, namespaces and projects', () => {
    if (!hostClusterId) {
      return;
    }

    const prefix = `k8s/clusters/${ hostClusterId }/v1`;

    Object.values(policies).filter((name) => !!name).forEach((name) => deleteResource(prefix, K3K_POLICY_TYPE, name));
    namespaces.forEach((name) => deleteResource(prefix, 'namespaces', name));
    projects.forEach((id) => deleteResource('v3', 'projects', id));

    if (removeK3k) {
      uninstallK3k(hostClusterId);
    }
  });
});
