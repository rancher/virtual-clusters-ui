import ComponentPo from '@rancher/cypress/e2e/po/components/component.po';
import LabeledInputPo from '@rancher/cypress/e2e/po/components/labeled-input.po';
import LabeledSelectPo from '@rancher/cypress/e2e/po/components/labeled-select.po';
import RadioGroupInputPo from '@rancher/cypress/e2e/po/components/radio-group-input.po';
import RcSectionPo from '@rancher/cypress/e2e/po/components/rc-section.po';

export type SecretMountRole = 'all' | 'server' | 'agent';

// pkg/virtual-clusters/components/CruK3KCluster/SecretMounts/SecretMount.vue, in its own section
// ComponentPo calls parent.get(selector), which searches the whole page, so children are found with find
export class SecretMountPo extends RcSectionPo {
  static readonly ROLE_INDEX: Record<SecretMountRole, number> = {
    all: 0, server: 1, agent: 2
  };

  secretSelect(): LabeledSelectPo {
    return new LabeledSelectPo(() => this.self().find('[data-testid="k3k-secret-mount-secret"]'));
  }

  selectSecret(name: string): Cypress.Chainable {
    this.secretSelect().toggle();

    return this.secretSelect().clickOptionWithLabel(name);
  }

  mountPath(): LabeledInputPo {
    return new LabeledInputPo(() => this.self().find('[data-testid="k3k-secret-mount-path"]'));
  }

  subPath(): LabeledInputPo {
    return new LabeledInputPo(() => this.self().find('[data-testid="k3k-secret-mount-sub-path"]'));
  }

  role(): RadioGroupInputPo {
    return new RadioGroupInputPo(() => this.self().find('[data-testid="k3k-secret-mount-role"]'));
  }

  selectRole(role: SecretMountRole): Cypress.Chainable {
    return this.role().set(SecretMountPo.ROLE_INDEX[role]);
  }

  title(): Cypress.Chainable {
    return this.header().find('.mount-title');
  }

  removeButton(): Cypress.Chainable {
    return this.header().find('button[aria-label="Remove"]');
  }
}

// pkg/virtual-clusters/components/CruK3KCluster/SecretMounts/index.vue
export default class SecretMountsPo extends RcSectionPo {
  constructor() {
    super('[data-testid="k3k-secret-mounts"]');
  }

  mount(index: number): SecretMountPo {
    return new SecretMountPo(() => this.self().find(`[data-testid="k3k-secret-mount-${ index }"]`));
  }

  mounts(): Cypress.Chainable {
    return this.self().find('.secret-mount');
  }

  addButton(): Cypress.Chainable {
    return this.self().find('[data-testid="k3k-secret-mounts-add"]');
  }

  add(): Cypress.Chainable {
    return this.addButton().click();
  }

  // mounts that have a secret selected
  counter(): Cypress.Chainable {
    return this.header().find('[data-testid="rc-counter-badge"]');
  }

  errorBanner(): ComponentPo {
    return new ComponentPo(() => this.self().find('[data-testid="k3k-secret-mounts-error"]'));
  }
}
