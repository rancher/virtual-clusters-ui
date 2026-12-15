import LabeledInputPo from '@rancher/cypress/e2e/po/components/labeled-input.po';
import LabeledSelectPo from '@rancher/cypress/e2e/po/components/labeled-select.po';
import RcSectionPo from '@rancher/cypress/e2e/po/components/rc-section.po';

// pkg/virtual-clusters/edit/k3k.io.virtualclusterpolicy/Quota.vue, one QuotaRow.vue per ArrayList row
export default class PolicyQuotaPo extends RcSectionPo {
  constructor() {
    super('[data-testid="k3k-policy-quota"]');
  }

  rows(): Cypress.Chainable {
    return this.content().find('[data-testid^="array-list-box"]');
  }

  row(index: number): Cypress.Chainable {
    return this.content().find(`[data-testid="array-list-box${ index }"]`);
  }

  typeSelect(index: number): LabeledSelectPo {
    return new LabeledSelectPo(() => this.row(index).find('[data-testid="k3k-policy-quota-type"]'));
  }

  selectType(index: number, label: string): Cypress.Chainable {
    this.typeSelect(index).toggle();

    return this.typeSelect(index).clickOptionWithLabel(label);
  }

  limit(index: number): LabeledInputPo {
    return new LabeledInputPo(() => this.row(index).find('[data-testid="k3k-policy-quota-limit"]'));
  }

  removeButton(index: number): Cypress.Chainable {
    return this.content().find(`[data-testid="array-list-remove-item-${ index }"]`);
  }

  addButton(): Cypress.Chainable {
    return this.content().find('[data-testid="array-list-button"]');
  }

  add(): Cypress.Chainable {
    return this.addButton().click();
  }
}
