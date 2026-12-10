import PolicyQuotaPo from '../../po/policies/policy-quota.po';
import VirtualClusterPolicyCreatePagePo from '../../po/policies/virtual-cluster-policy-create.po';
import VirtualClusterPolicyEditPagePo from '../../po/policies/virtual-cluster-policy-edit.po';
import PolicyFormPo from '../../po/policies/policy-form.po';
import { HOST_CLUSTER } from '../../utils/provisioning';
import {
  clusterIdByName, createVirtualClusterPolicy, deleteResource, k3kIsInstalled, loginAsAdmin, uninstallK3k, K3K_POLICY_TYPE
} from '../../utils/rancher-api';

const RESOURCE_ALLOCATION = 'Resource Allocation';

// labels of GENERIC_QUOTA_TYPES in pkg/virtual-clusters/utils/quota.js
//   
const TYPE_COUNT = 17;
const CONFIG_MAPS = 'ConfigMap Count';
const CPU = 'CPU';
const MEMORY = 'Memory';
const PODS = 'Pods';
const SECRETS = 'Secret Count';

describe('policy quota', { tags: ['@adminUser'] }, () => {
  let hostClusterId = '';
  let removeK3k = false;
  let root = '';
  const createdPolicies: string[] = [];

  before(() => {
    loginAsAdmin();

    clusterIdByName(HOST_CLUSTER).then((id) => {
      hostClusterId = id;

      k3kIsInstalled(id).then((installed) => {
        removeK3k = !installed;
      });
      cy.installK3k(id);
    });

    cy.createE2EResourceName('quota').then((name: string) => {
      root = name;
    });
  });

  beforeEach(() => {
    loginAsAdmin();
  });

  function newPolicyName(context: string): string {
    const name = `${ root }-${ context }-${ Cypress.currentRetry }`;

    createdPolicies.push(name);

    return name;
  }

  function openQuota(page: PolicyFormPo): PolicyQuotaPo {
    const quota = page.quota();

    page.expandSection(RESOURCE_ALLOCATION);
    quota.expand();

    return quota;
  }

  function saveAndCaptureQuota(page: VirtualClusterPolicyCreatePagePo): Cypress.Chainable<any> {
    cy.intercept({ method: 'POST', url: new RegExp(`/k8s/clusters/${ hostClusterId }/v1/k3k\\.io\\.virtualclusterpolic(y|ies)(\\?|$)`) }).as('createPolicy');

    page.save().click();

    return cy.wait('@createPolicy').then(({ request, response }) => {
      expect(response?.statusCode, 'create policy').to.eq(201);

      return request.body?.spec?.quota?.hard;
    });
  }

  describe('resource types', () => {
    it('adds a row for the next unused resource type', () => {
      const quota = openQuota(VirtualClusterPolicyCreatePagePo.navTo(hostClusterId));

      quota.add();
      quota.typeSelect(0).checkOptionSelected(CONFIG_MAPS);

      quota.add();
      quota.typeSelect(1).checkOptionSelected(CPU);
    });

    it('does not offer a resource type that another row uses', () => {
      const quota = openQuota(VirtualClusterPolicyCreatePagePo.navTo(hostClusterId));

      quota.add();
      quota.add();

      quota.typeSelect(0).toggle();
      quota.typeSelect(0).getOptionsAsStrings().should((labels: string[]) => {
        expect(labels).to.include(CONFIG_MAPS);
        expect(labels).not.to.include(CPU);
        expect(labels).to.have.length(TYPE_COUNT - 1);
      });
    });

    it('stops adding rows once every resource type has a row', () => {
      const quota = openQuota(VirtualClusterPolicyCreatePagePo.navTo(hostClusterId));

      Cypress._.times(TYPE_COUNT, () => quota.add());

      quota.rows().should('have.length', TYPE_COUNT);
      quota.addButton().should('not.exist');
    });
  });

  describe('saving', () => {
    it('saves each limit under its resource type', () => {
      const page = VirtualClusterPolicyCreatePagePo.navTo(hostClusterId);
      const quota = openQuota(page);

      page.nameNsDescription().name().set(newPolicyName('save'));

      quota.add();
      quota.selectType(0, PODS);
      quota.limit(0).set('10');

      quota.add();
      quota.selectType(1, MEMORY);
      quota.limit(1).set('128');

      saveAndCaptureQuota(page).should('deep.equal', { pods: '10', memory: '128Mi' });
    });

    it('moves the limit to the resource type a row is changed to', () => {
      const page = VirtualClusterPolicyCreatePagePo.navTo(hostClusterId);
      const quota = openQuota(page);

      page.nameNsDescription().name().set(newPolicyName('retype'));

      quota.add();
      quota.limit(0).set('5');
      quota.selectType(0, SECRETS);
      quota.limit(0).value().should('eq', '');
      quota.limit(0).set('7');

      saveAndCaptureQuota(page).should('deep.equal', { 'count/secrets': '7' });
    });

    it('removes the limit with its row', () => {
      const page = VirtualClusterPolicyCreatePagePo.navTo(hostClusterId);
      const quota = openQuota(page);

      page.nameNsDescription().name().set(newPolicyName('remove'));

      quota.add();
      quota.selectType(0, PODS);
      quota.limit(0).set('10');
      quota.add();
      quota.limit(1).set('3');

      quota.removeButton(0).click();
      quota.rows().should('have.length', 1);
      quota.typeSelect(0).checkOptionSelected(CONFIG_MAPS);

      saveAndCaptureQuota(page).should('deep.equal', { 'count/configmaps': '3' });
    });
  });

  it('shows the saved limits when the policy is edited', () => {
    const name = newPolicyName('edit');

    createVirtualClusterPolicy(hostClusterId, name, [], { allowedMode: 'shared', quota: { hard: { pods: '10', 'count/secrets': '4' } } });

    const quota = openQuota(VirtualClusterPolicyEditPagePo.navTo(hostClusterId, name));
    const shown: Record<string, string> = {};

    quota.rows().should('have.length', 2);

    // rows follow the key order of the policy the api returns, not the order the keys were written in
    //   
    [0, 1].forEach((i) => {
      quota.typeSelect(i).self().find('.vs__selected').invoke('text')
        .then((label) => {
          quota.limit(i).value().then((value) => {
            shown[label.trim()] = value;
          });
        });
    });

    cy.wrap(shown).should('deep.equal', { [PODS]: '10', [SECRETS]: '4' });
  });

  after('remove the policies and k3k', () => {
    if (!hostClusterId) {
      return;
    }

    createdPolicies.forEach((name) => deleteResource(`k8s/clusters/${ hostClusterId }/v1`, K3K_POLICY_TYPE, name));

    if (removeK3k) {
      uninstallK3k(hostClusterId);
    }
  });
});
