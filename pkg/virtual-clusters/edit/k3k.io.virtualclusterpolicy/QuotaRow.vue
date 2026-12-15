<script>
import Select from '@shell/components/form/Select';
import UnitInput from '@shell/components/form/UnitInput';

export default {
  emits: ['type-change', 'update'],

  components: {
    UnabeledSelect: Select,
    UnitInput
  },

  props: {
    mode: {
      type:     String,
      required: true,
    },

    types: {
      type:    Array,
      default: () => []
    },

    type: {
      type:    String,
      default: ''
    },

    typeOption: {
      type:    Object,
      default: () => ({})
    },

    value: {
      type:    Object,
      default: () => {
        return {};
      }
    }
  },

  methods: {
    // delete the old type key and tell the parent component to add a new one
    updateType(type) {
      if (typeof this.value[this.type] !== 'undefined') {
        delete this.value[this.type];
      }

      this.$emit('type-change', type);
    },

    updateQuotaLimit(type, val) {
      this.value[type] = val;
      this.$emit('update');
    }
  },
};
</script>
<template>
  <div class="k3k-input-row">
    <UnabeledSelect
      :value="type"
      :mode="mode"
      :options="types"
      data-testid="k3k-policy-quota-type"
      @update:value="updateType($event)"
    />
    <UnitInput
      :value="value[type]"
      :mode="mode"
      data-testid="k3k-policy-quota-limit"
      :placeholder="typeOption.placeholder"
      :increment="typeOption.increment"
      :input-exponent="typeOption.inputExponent"
      :base-unit="typeOption.baseUnit"
      :output-modifier="true"
      @update:value="updateQuotaLimit( type, $event)"
    />
  </div>
</template>

