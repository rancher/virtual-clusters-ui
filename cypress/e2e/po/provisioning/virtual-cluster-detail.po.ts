import ClusterManagerDetailPagePo from '@rancher/cypress/e2e/po/detail/provisioning.cattle.io.cluster/cluster-detail.po';
import TabbedPo from '@rancher/cypress/e2e/po/components/tabbed.po';
import CheckboxInputPo from '@rancher/cypress/e2e/po/components/checkbox-input.po';
import LabeledInputPo from '@rancher/cypress/e2e/po/components/labeled-input.po';
import LabeledSelectPo from '@rancher/cypress/e2e/po/components/labeled-select.po';
import RcSectionPo from '@rancher/cypress/e2e/po/components/rc-section.po';

export const HCP_TAB = 'hcp';
export const RELATED_TAB = 'related';

/**
 * Provisioning cluster detail page of a virtual cluster.
 * The HCP tab is added by the extension (pkg/virtual-clusters/index.ts) for clusters annotated with hcp mode.
 */
export default class VirtualClusterDetailPagePo extends ClusterManagerDetailPagePo {
  tabs(): TabbedPo {
    return new TabbedPo();
  }

  tab(name: string): Cypress.Chainable {
    return this.self().find(`li[data-testid="${ name }"]`);
  }

  tabButton(name: string): Cypress.Chainable {
    return this.self().find(`[data-testid="btn-${ name }"]`);
  }

  hcpRegistrationTitle(): Cypress.Chainable {
    return this.self().contains('Registration command');
  }

  registrationCommand(options?: Partial<Cypress.Timeoutable>): Cypress.Chainable {
    return this.self().find('code.registration-command', options);
  }

  noServerAddressWarning(): Cypress.Chainable {
    return this.self().contains('No server address reachable by external workers was found');
  }

  pendingMessage(): Cypress.Chainable {
    return this.self().contains('Waiting for the virtual cluster to provision');
  }

  appendedArgs(): Cypress.Chainable {
    return this.registrationCommand().find('.appended-arg');
  }

  noHostAccessBanner(): Cypress.Chainable {
    return this.self().find('[data-testid="k3k-hcp-no-host-access"]');
  }

  errorMessage(): Cypress.Chainable {
    return this.self().find('[data-testid="k3k-hcp-error"]');
  }

  advancedOptions(): RcSectionPo {
    return new RcSectionPo(() => this.self().find('[data-testid="k3k-hcp-advanced"]'));
  }

  nodeName(): LabeledInputPo {
    return new LabeledInputPo('[data-testid="k3k-hcp-node-name"]');
  }

  nodeExternalIp(): LabeledInputPo {
    return new LabeledInputPo('[data-testid="k3k-hcp-node-external-ip"]');
  }

  nodeIp(): LabeledInputPo {
    return new LabeledInputPo('[data-testid="k3k-hcp-node-ip"]');
  }

  insecureCheckbox(): CheckboxInputPo {
    return new CheckboxInputPo('[data-testid="k3k-hcp-insecure"]');
  }

  nodeLabels(): RcSectionPo {
    return new RcSectionPo(() => this.self().find('[data-testid="k3k-hcp-node-labels"]'));
  }

  taints(): RcSectionPo {
    return new RcSectionPo(() => this.self().find('[data-testid="k3k-hcp-taints"]'));
  }

  // shared by the node label and taint sections
  addKeyValueRow(section: RcSectionPo): Cypress.Chainable {
    return section.content().find('[data-testid="add_row_item_button"]').click();
  }

  keyValueKey(section: RcSectionPo, index: number): LabeledInputPo {
    return new LabeledInputPo(() => section.content().find(`[data-testid="input-kv-item-key-${ index }"]`));
  }

  // RcKeyValue renders the value as a textarea when valueMultiline is on, its default
  keyValueValue(section: RcSectionPo, index: number): LabeledInputPo {
    return new LabeledInputPo(() => section.content().find(`[data-testid="kv-item-value-${ index }"]`).find('textarea, input'));
  }

  taintEffect(index: number): LabeledSelectPo {
    return new LabeledSelectPo(() => this.taints().content().find(`[data-testid="taints-effect-row-${ index }"]`));
  }
}
