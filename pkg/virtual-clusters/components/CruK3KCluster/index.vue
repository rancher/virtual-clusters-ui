<script>
import { mapGetters } from 'vuex';
import cloneDeep from 'lodash/cloneDeep';

import LabeledSelect from '@shell/components/form/LabeledSelect';
import NameNsDescription from '@shell/components/form/NameNsDescription';

import CruResource from '@shell/components/CruResource';
import Loading from '@shell/components/Loading';
import RcLabelsAndAnnotations from '@shell/components/RcLabelsAndAnnotations.vue';
import ArrayList from '@shell/components/form/ArrayList';

import RcKeyValue from '@shell/components/form/RcKeyValue.vue';
import { Banner } from '@components/Banner';
import LabeledInput from '@components/Form/LabeledInput/LabeledInput.vue';
import ClusterAppearance from '@shell/components/form/ClusterAppearance';
import { RcSection } from '@components/RcSection';
import { RcContentGroup } from '@components/Layout';

import ClusterMembershipEditor from '@shell/components/form/Members/ClusterMembershipEditor';
import { useClusterMembership, saveRoleBindings } from '@shell/composables/useClusterMembership';
import { CAPI, MANAGEMENT, NAMESPACE } from '@shell/config/types';
import { SETTING } from '@shell/config/settings';
import CreateEditView from '@shell/mixins/create-edit-view';
import FormValidation from '@shell/mixins/form-validation';
import { _CREATE, _VIEW } from '@shell/config/query-params';
import { allHash } from '@shell/utils/promise';
import { CLUSTER_BADGE } from '@shell/config/labels-annotations';

import { K3K } from '../../types';
import {
  PROVIDER, PARENT_CLUSTER, PARENT_CLUSTER_DISPLAY, K3K_NAMESPACE, K3K_MODE
} from '../../labels-annotations';
import InstallK3k from '../InstallK3k.vue';
import Networking from './Networking.vue';
import Storage from './Storage.vue';
import ClusterPolicy from './ClusterPolicy.vue';
import SecretMounts from './SecretMounts/index.vue';
import Mode from '../Mode.vue';
import Sync, { SYNC_CONTEXT } from '../Sync';
import NotAllowed from '../Sync/NotAllowed.vue';
import PolicyAffinity from '../../edit/k3k.io.virtualclusterpolicy/PolicyAffinity.vue';
import K3kVersionBanner from '../K3kVersionBanner.vue';

import { MODES, isApiServerExposed, resetModeSpecificSync } from '../../utils/shared';
import { fieldIsSupported, getK3kVersion, versionSupportsHcp } from '../../utils/k3kInstalled';

import importConfigMapTemplate from '../../resources/import-configmap.json';
import importJobTemplate from '../../resources/import-job.json';
import merge from 'lodash/merge';
import { set } from '@shell/utils/object';
import isEmpty from 'lodash/isEmpty';

// Pinned fallback for the cluster import job image; used when the
// 'shell-image' setting is empty. Kept in sync with the rancher/shell
// version shipped with the minimum supported Rancher release.
const DEFAULT_IMPORT_JOB_IMAGE = 'rancher/shell:v0.7.0';

// Returns true if the first segment of an image reference is a registry
// host (contains '.' or ':', or is 'localhost'), mirroring containerd's
// reference parsing.
function imageHasRegistry(image) {
  const firstSegment = image.split('/')[0];

  return firstSegment.includes('.') || firstSegment.includes(':') || firstSegment === 'localhost';
}

const defaultCluster = {
  type:       K3K.CLUSTER,
  apiVersion: 'k3k.io/v1beta1',
  kind:       'Cluster',
  metadata:   {
    name:      '',
    namespace: ''
  },
  spec: {
    mode:        MODES.SHARED,
    agents:      0,
    persistence: {
      storageRequestSize: '5Gi',
      type:               'dynamic',
    },
    servers:      1,
    nodeSelector: {},
    sync:         {
      storageClasses:
       { enabled: true }
    },
    secretMounts: []
  }
};
  // map of fields in k3kCluster that are superceded by policy configuration, in the format k3kCluster key: policy key
const POLICY_OVERRIDES = {
  mode:           'allowedMode',
  nodeSelector:   'defaultNodeSelector',
  sync:           'sync',
  agentAffinity:  'defaultAgentAffinity',
  serverAffinity: 'defaultServerAffinity'
};

/**
 * provisioning.cattle.io.cluster default annotations
 *
 * also set before creation:
 * PARENT_CLUSTER - host cluster's norman cluster id
 * PARENT_CLUSTER_DISPLAY - host cluster provisioning cluster displayName model property
 * K3K_NAMESPACE - namespace of the k3k cluster in the host cluster
 */
const defaultAnnotations = {
  // prevent k3s-upgrade-controller from running: this will be managed by k3k
  'rancher.io/imported-cluster-version-management': 'false',
  // display machine provider in cluster mgmt list
  [PROVIDER]:                                       'k3k'
};

export default {
  emits: ['update:value'],

  components: {
    LabeledSelect,
    NameNsDescription,
    CruResource,
    Loading,
    RcLabelsAndAnnotations,
    ClusterMembershipEditor,
    Banner,
    LabeledInput,
    RcKeyValue,
    ClusterAppearance,
    InstallK3k,
    Networking,
    Storage,
    ArrayList,
    ClusterPolicy,
    Mode,
    Sync,
    PolicyAffinity,
    K3kVersionBanner,
    SecretMounts,
    RcSection,
    RcContentGroup,
    NotAllowed
  },

  mixins: [CreateEditView, FormValidation],

  props: {
    mode: {
      type:     String,
      required: true,
    },

    value: {
      type:     Object,
      required: true,
    },

    provider: {
      type:     String,
      required: true,
    },
  },

  name: 'CruK3KCluster',

  setup() {
    return useClusterMembership();
  },

  async fetch() {
    const hash = {};

    if (this.$store.getters['management/schemaFor'](CAPI.RANCHER_CLUSTER)) {
      hash.provClusters = this.$store.dispatch('management/findAll', { type: CAPI.RANCHER_CLUSTER });
    }
    if (this.$store.getters['management/schemaFor'](MANAGEMENT.CLUSTER)) {
      hash.mgmtClusters = this.$store.dispatch('management/findAll', { type: MANAGEMENT.CLUSTER });
    }

    const res = await allHash(hash);

    this.provClusters = res.provClusters;

    if (this.mode === _CREATE) {
      this.k3kCluster = await this.$store.dispatch('management/create', cloneDeep(defaultCluster));
    } else {
      const ns = this.value.metadata?.annotations?.[K3K_NAMESPACE] || '';
      const id = `${ ns }/${ this.value.metadata.name }`;
      const parentClusterId = this.value.metadata?.annotations?.[PARENT_CLUSTER] || '';

      const parentProvCluster = this.provClusters.find((c) => c?.mgmt?.id === parentClusterId);

      try {
        const res = await this.$store.dispatch('management/request', {
          url:    `/k8s/clusters/${ parentClusterId }/v1/k3k.io.clusters/${ id }`,
          method: 'GET',
        });

        this.k3kCluster = res || {};
        this.parentClusterId = parentProvCluster.id;
        this.parentCluster = parentProvCluster;
        // on edit, the parent display name annotation is used as a display-only fallback if the user currently loading the form can't view the parent prov cluster obeject
        this.parentClusterDisplayAnnotation = this.value.metadata.annotations[PARENT_CLUSTER_DISPLAY];
      } catch (e) {
        this.errors.push(e);
      }
    }

    this.k3sVersions = await this.$store.dispatch('management/request', { url: '/v1-k3s-release/releases' });
  },

  created() {
    this.registerAfterHook(this.saveRoleBindings, 'save-role-bindings');

    // a virtual cluster is imported once, when it is created
    if (this.isCreate) {
      this.registerAfterHook(this.importCluster, 'import-cluster');
    }
  },

  watch: {
    'k3kCluster.spec.expose'(neu) {
      if (neu.ingress) {
        this.fvFormRuleSets.push({
          path:       'spec.tlsSANs',
          rules:      ['required'],
          rootObject: this.k3kCluster
        });
      } else {
        const tlsSANsRule = this.fvFormRuleSets.findIndex((r) => r.path === 'spec.tlsSANs');

        if (tlsSANsRule >= 0) {
          this.fvFormRuleSets.splice(tlsSANsRule, 1);
        }
      }
    },

    clusterBadgeAbbreviation: {
      immediate: true,
      handler(neu) {
        if (!neu) {
          return;
        }

        if (Object.keys(neu.badge).length <= 0) {
          return;
        }

        const obj = {
          [CLUSTER_BADGE.ICON_TEXT]: neu.badge.iconText,
          [CLUSTER_BADGE.COLOR]:     neu.badge.color,
          [CLUSTER_BADGE.TEXT]:      neu.badge.text
        };

        this.value.metadata.annotations = {
          ...this.value.metadata.annotations,
          ...obj
        };
      }
    },

    /**
   * When users select a policy the k3k cluster spec is updated to match it
   * if a particular field is undefined in the new policy the k3k cluster is updated to match defaultCluster
   */
    policy: {
      handler(neu) {
        // the policy cannot be changed after creation, and spec.mode is immutable
        // on edit, the saved values must not be replaced by defaults
        if (!this.isCreate) {
          return;
        }

        const applyPolicyOverrides = (policySpec = {}) => {
          for (const [clusterKey, policyKey] of Object.entries(POLICY_OVERRIDES)) {
            const policyValue = policySpec[policyKey];
            const fallbackValue = defaultCluster.spec[clusterKey];

            this.k3kCluster.spec[clusterKey] = policyValue !== undefined ? cloneDeep(policyValue) : cloneDeep(fallbackValue);
          }
        };

        applyPolicyOverrides(neu?.spec);
      },
      deep: true
    },

    async parentCluster(neu) {
      const mgmtId = neu?.mgmt?.id;

      if (!mgmtId) {
        this.supportsTopology = false;
        this.supportsHcp = true;
        this.k3kVersion = '';

        return;
      }

      try {
        this.supportsTopology = await fieldIsSupported(this.$store, mgmtId, K3K.CLUSTER, 'spec.serverAffinity');
      } catch {
        this.supportsTopology = false;
      }

      this.k3kVersion = await getK3kVersion(this.$store, mgmtId);
      this.supportsHcp = versionSupportsHcp(this.k3kVersion);
    },

    supportsHcp(neu) {
      if (!neu && this.isCreate && this.isHcpMode) {
        this.k3kCluster.spec.mode = MODES.SHARED;
        this.resetSync();
      }
    },

    supportsTopology(neu) {
      if (!neu && this.k3kCluster?.spec) {
        delete this.k3kCluster.spec.agentAffinity;
        delete this.k3kCluster.spec.serverAffinity;
      }
    }
  },

  data() {
    return {
      SYNC_CONTEXT,
      k3kInstalled:                   false,
      policy:                         null,
      connectingToHost:               false,
      provClusters:                   [],
      parentCluster:                  {}, // provisioning cluster representing the "host cluster"
      parentClusterDisplayAnnotation: '',
      k3kCluster:                     {},
      k3sVersions:                    [],
      supportsTopology:               false, // k3k < 1.1.0 does not support fields configured in the 'Topology' tab
      supportsHcp:                    true, // k3k < 1.2.0 rejects hcp mode
      k3kVersion:                     '', // '' when k3k is not installed or its app cannot be read
      // target namespace created by an earlier save attempt of this form and not deleted since
      // { name, hostClusterId } - host cluster is also tracked to avoid deleting (or failing to create) a namespace in a different cluster
      createdNamespace:               null,
      fvFormRuleSets:                 [
        {
          path:  'metadata.name',
          rules: ['required']
        },
        {
          path:       'metadata.namespace',
          rootObject: this.k3kCluster,
          rules:      ['namespaceRequired']
        },
        {
          path:           'policyForValidation',
          rootObject:     this,
          rules:          ['required'],
          translationKey: 'k3k.policy.label'
        },
        {
          path:           'parentCluster.id',
          rootObject:     this,
          rules:          ['required'],
          translationKey: 'k3k.hostCluster.label'
        },
        {
          path:       'k3kCluster.spec.expose',
          rootObject: this,
          rules:      ['hcpExposed'],
        },
      ],
      /**
       * store k3kCluster and provisioning cluster configuration immediately before saving/importing the cluster
       * if saving/importing goes wrong, we want to be able to delete the clusters and let the user try again
       * the objects will be altered by saving the first time (eg annotations added)
       * so we need to track their pre-save state to offer a proper do-over
       */
      provClusterBeforeSave: null,
      k3kClusterBeforeSave:  null,
      VIEW:                  _VIEW,
      defaultVersionLabel:   this.t('k3k.k3sVersion.default')
    };
  },

  computed: {
    ...mapGetters({
      t:                        'i18n/withFallback',
      clusterBadgeAbbreviation: 'customisation/getPreviewCluster',
      clusterReady:             'clusterReady'
    }),

    fvExtraRules() {
      return {
        namespaceRequired: (ns) => {
          return !ns ? this.t('validation.required', { key: this.t('tableHeaders.namespace') }) : null;
        },
        // hcp worker nodes run outside the host cluster, so they cannot reach a server that is only on its ClusterIP
        hcpExposed: (expose) => {
          return this.isHcpMode && !isApiServerExposed(expose) ? this.t('k3k.expose.hcpRequired') : null;
        }
      };
    },

    policyForValidation() {
      return this.policy === null ? '' : this.policy;
    },

    hasPolicy() {
      return this.policy && !isEmpty(this.policy);
    },

    isCreate() {
      return this.mode === _CREATE;
    },

    k3sVersionOptions() {
      const out = (this.k3sVersions?.data || []).map((d) => d.version.replace('+', '-')).reverse();

      out.unshift(this.defaultVersionLabel);

      return out;
    },

    localValue: {
      get() {
        return this.value;
      },
      set(newValue) {
        this.$emit('update:value', newValue);
      }
    },

    isSharedMode() {
      return this.k3kCluster?.spec?.mode === MODES.SHARED;
    },

    isVirtualMode() {
      return this.k3kCluster?.spec?.mode === MODES.VIRTUAL;
    },

    isHcpMode() {
      return this.k3kCluster?.spec?.mode === MODES.HCP;
    },

    doneLocationOverride() {
      if (this.isCreate && this.k3kCluster?.spec?.mode === MODES.HCP) {
        return this.value.detailLocation;
      }

      return null;
    },

  },

  methods: {
    async saveRoleBindings() {
      await this.value.waitForMgmt();

      return saveRoleBindings(this.membershipUpdate, this.value.mgmt.id);
    },

    updateName({ name }) {
      this.k3kCluster.metadata.name = name;
    },

    updateVersion(e) {
      if (e && e !== this.defaultVersionLabel) {
        this.k3kCluster.spec.version = e;
      } else {
        delete this.k3kCluster.spec.version;
      }
    },

    async findNormanCluster() {
      if (this.parentCluster) {
        return await this.parentCluster.findNormanCluster();
      }
    },

    // create the k3k cluster crd
    async createCluster() {
      const normanCluster = await this.findNormanCluster();

      const baseUrl = `/k8s/clusters/${ normanCluster?.id }/v1`;

      const k3kUrl = `${ baseUrl }/k3k.io.clusters`;

      const res = await this.$store.dispatch('management/request', {
        url:    k3kUrl,
        method: 'POST',
        data:   this.k3kCluster
      });

      for (const key in res) {
        if (!key.startsWith('_')) {
          set(this.k3kCluster, key, res[key]);
        }
      }
    },

    // resolve the image used by the import job: honor the 'shell-image'
    // setting if configured, otherwise fall back to a pinned default, and
    // prefix with 'system-default-registry' so air-gapped installs pull
    // from their private registry (same behavior as Rancher's own shell pods)
    async importJobImage() {
      let image = DEFAULT_IMPORT_JOB_IMAGE;

      try {
        const shellImage = await this.$store.dispatch('management/find', {
          type: MANAGEMENT.SETTING,
          id:   'shell-image'
        });

        if (shellImage?.value) {
          image = shellImage.value;
        }
      } catch {}

      if (!imageHasRegistry(image)) {
        try {
          const registrySetting = await this.$store.dispatch('management/find', {
            type: MANAGEMENT.SETTING,
            id:   SETTING.SYSTEM_DEFAULT_REGISTRY
          });
          const registry = registrySetting?.value;

          if (registry) {
            image = `${ registry }/${ image }`;
          }
        } catch {}
      }

      return image;
    },

    // rancher grants the cluster creator access to the new mgmt cluster namespace asynchronously
    // a token request made before that grant lands is rejected with 403
    async getOrCreateTokenWhenPermitted() {
      const maxAttempts = 60;

      for (let attempt = 1; ; attempt++) {
        try {
          return await this.value.getOrCreateToken();
        } catch (e) {
          const status = e?._status || e?.status;
          const forbidden = status === 403 || /forbidden/i.test(e?.code || e?.message || '');

          if (!forbidden || attempt >= maxAttempts) {
            throw e;
          }
          await new Promise((resolve) => setTimeout(resolve, 1000));
        }
      }
    },

    // create import cluster command from new prov cluster
    // run a job to generate kubeconfig and run the import command on the virtual cluster
    async importCluster() {
      let clusterToken;

      try {
        clusterToken = await this.getOrCreateTokenWhenPermitted();
        let attempts = 0;
        const maxAttempts = 240; // 60-second wait before timing out

        while (!clusterToken.command && attempts < maxAttempts) {
          attempts++;
          await new Promise((resolve) => setTimeout(resolve, 250));
        }

        if (!clusterToken.command) {
          throw new Error(this.t('k3k.errors.gettingToken'));
        }
      } catch (e) {
        throw new Error(`${ this.t('k3k.errors.creatingAndRegisteringCluster') } ${ e?.message || e }`, { cause: e });
      }

      const command = clusterToken.command.split(' ');
      const registrationUrl = command[command.length - 1];

      let _importJob = JSON.stringify(importJobTemplate).replaceAll(/K3K_NAME/g, this.value.metadata.name);

      _importJob = _importJob.replaceAll(/__url/g, registrationUrl);
      _importJob = _importJob.replaceAll(/__shell_image/g, await this.importJobImage());

      const _importConfigMap = JSON.stringify(importConfigMapTemplate).replaceAll(/K3K_NAME/g, this.value.metadata.name);

      const importJob = JSON.parse(_importJob);

      const configMap = JSON.parse(_importConfigMap);

      importJob.metadata.namespace = this.k3kCluster?.metadata?.namespace;
      configMap.metadata.namespace = this.k3kCluster?.metadata?.namespace;

      const normanCluster = await this.findNormanCluster();

      const baseUrl = `/k8s/clusters/${ normanCluster?.id }/v1`;

      const cmUrl = `${ baseUrl }/configmaps`;
      const jobUrl = `${ baseUrl }/batch.jobs`;

      try {
        await this.$store.dispatch('management/request', {
          url:    cmUrl,
          method: 'POST',
          data:   configMap
        });

        await this.$store.dispatch('management/request', {
          url:    jobUrl,
          method: 'POST',
          data:   importJob
        });
      } catch (e) {
        this.errors.push(e);
      }
    },

    async saveOverride(btnCb) {
      // Remove empty secret mounts before saving
      if (this.k3kCluster.spec.secretMounts) {
        this.k3kCluster.spec.secretMounts = this.k3kCluster.spec.secretMounts.filter((m) => m.secretName || m.mountPath);
        if (!this.k3kCluster.spec.secretMounts.length) {
          delete this.k3kCluster.spec.secretMounts;
        }
      }

      this.provClusterBeforeSave = cloneDeep(this.value);
      this.k3kClusterBeforeSave = cloneDeep(this.k3kCluster);

      const cluster = await this.findNormanCluster();

      try {
        if (this.mode === _CREATE) {
          const targetNamespace = this.k3kCluster.metadata.namespace;
          const hostClusterId = this.parentCluster?.mgmt?.id;
          const createdEarlier = this.createdNamespace?.name === targetNamespace && this.createdNamespace?.hostClusterId === hostClusterId;

          // the target changed since an earlier attempt created a namespace, which is no longer used
          if (this.createdNamespace && !createdEarlier) {
            await this.deleteStaleNamespace();
          }

          // create the target namespace first
          if (!createdEarlier && await this.$refs.clusterPolicy.createNamespaceIfNeeded()) {
            this.createdNamespace = { name: targetNamespace, hostClusterId };
          }

          // create the k3k cluster crd
          await this.createCluster();

          // Add annotations so the ui knows the imported cluster is a virtual cluster, and which is its parent cluster
          // annotate both the mgmt id, used to make requests to the host cluster, and the prov cluster name, which is the human-readable name
          this.value.metadata = this.value.metadata || {};
          merge(this.value.metadata.annotations, defaultAnnotations);

          this.value.metadata.annotations[PARENT_CLUSTER] = cluster.id;

          this.value.metadata.annotations[PARENT_CLUSTER_DISPLAY] = this.parentCluster.displayName || this.parentCluster.name;
          this.value.metadata.annotations[K3K_NAMESPACE] = this.k3kCluster.metadata.namespace;
          // lets the detail page gate mode-specific UI without having to fetch the k3k cluster
          this.value.metadata.annotations[K3K_MODE] = this.k3kCluster.spec?.mode;
        } else {
          // save existing k3kCluster
          await cluster.$dispatch('request', {
            url:    `/k8s/clusters/${ cluster?.id }/v1/k3k.io.clusters/${ this.k3kCluster.id }`,
            method: 'PUT',
            data:   this.k3kCluster
          });
        }

        // this.save is a method defined in the create edit view mixin
        // it handles errors returned when POSTing the new provisioning cluster
        // we need to catch them in this context as well, to clean up other resources so the user can re-try creating the virtual cluster
        const cb = async(passed) => {
          if (!passed && this.mode === _CREATE) {
            try {
              await this.deleteResourcesForRedo();
            } catch (e) {
              this.errors.push(e);

              return btnCb(false);
            }
          }

          return btnCb(passed);
        };

        await this.save(cb);
      } catch (err) {
        this.errors.push(err);
        btnCb(false);
      }
    },

    // if created, delete the k3k cluster, provisioning cluster and (if we created one)
    // the target namespace, and reset this.k3kCluster and this.localValue (prov cluster)
    // so that the user can retry clicking save
    // only used during create, never edit
    async deleteResourcesForRedo() {
      const errors = [];
      const namespaceToClean = this.createdNamespace;

      try {
        await this.deleteK3kCluster();
      } catch (e) {
        errors.push(e);
      }

      try {
        await this.deleteProvCluster();
      } catch (e) {
        errors.push(e);
      }

      if (namespaceToClean) {
        try {
          await this.deleteNamespace(namespaceToClean);
          this.createdNamespace = null;
        } catch (e) {
          errors.push(e);
        }
      }

      // If any errors occurred, throw them
      if (errors.length > 0) {
        if (errors.length === 1) {
          throw errors[0];
        }
        throw new Error(errors.map((e) => e?.message || String(e)).join('\n'));
      }
    },

    async deleteK3kCluster() {
      try {
        if (this.k3kCluster?.id) {
          const revertedK3kCluster = await this.$store.dispatch('management/clone', { resource: this.k3kClusterBeforeSave });

          const cluster = await this.findNormanCluster();
          const { name, namespace } = this.k3kCluster.metadata || {};

          if (name && namespace) {
            try {
              const url = `/k8s/clusters/${ cluster?.id }/v1/k3k.io.clusters/${ namespace }/${ name }`;

              await this.$store.dispatch('management/request', {
                url,
                method: 'DELETE'
              });
            } catch (e) {
              this.errors.push(e);
            }
            this.k3kCluster = revertedK3kCluster;
          }
        }
      } catch (e) {
        // warn users the k3k cluster might still exist
        throw new Error(`${ this.t('k3k.errors.deletingK3kCluster') }\n${ e?.message || e }`, { cause: e });
      }
    },

    async deleteProvCluster() {
      try {
        if (this.value?.id) {
          const revertedProvCluster = await this.$store.dispatch('management/clone', { resource: this.provClusterBeforeSave });

          await this.value.remove();
          this.localValue = revertedProvCluster;
        }
      } catch (e) {
        // warn users the prov cluster might still exist
        throw new Error(`${ this.t('k3k.errors.deletingProvCluster') }\n${ e?.message || e }`, { cause: e });
      }
    },

    // best-effort rollback for a namespace ClusterPolicy created via createNamespaceIfNeeded
    // deleted on the host it was created on, which may no longer be the selected host
    async deleteNamespace({ name, hostClusterId }) {
      try {
        await this.$store.dispatch('management/request', {
          url:    `/k8s/clusters/${ hostClusterId }/v1/${ NAMESPACE }/${ name }`,
          method: 'DELETE',
        });
      } catch (e) {
        throw new Error(`${ this.t('k3k.errors.deletingNamespace') }\n${ e?.message || e }`, { cause: e });
      }
    },

    // best-effort: failing to remove the unused namespace must not block creating the cluster in the new target
    async deleteStaleNamespace() {
      try {
        await this.deleteNamespace(this.createdNamespace);
      } catch (e) {
        if (e?.cause?.status !== 404) {
          console.warn('Unable to delete unused namespace', this.createdNamespace, e); // eslint-disable-line no-console
        }
      }

      this.createdNamespace = null;
    },

    resetSync() {
      this.k3kCluster.spec.sync = resetModeSpecificSync(this.k3kCluster.spec.sync);
    },

    cancel() {
      this.$router.push({
        name:   'c-cluster-product-resource',
        params: {
          cluster:  this.$route.params.cluster,
          product:  this.$store.getters['productId'],
          resource: CAPI.RANCHER_CLUSTER,
        },
      });
    },
  }
};
</script>

<template>
  <Loading v-if="$fetchState.pending" />
  <CruResource
    v-else
    :mode="mode"
    :resource="value"
    :errors="fvUnreportedValidationErrors"
    :validation-passed="fvFormIsValid"
    component-testid="cluster-manager-virtual-cluster"
    :cancel-event="true"
    :show-toc="true"
    @finish="saveOverride"
    @error="e => errors = e"
    @cancel="cancel"
  >
    <K3kVersionBanner :parent-cluster="parentCluster" />
    <NameNsDescription
      v-if="!isView"
      v-model:value="localValue"
      :mode="mode"
      :namespaced="false"
      name-label="cluster.name.label"
      name-placeholder="cluster.name.placeholder"
      description-label="cluster.description.label"
      description-placeholder="cluster.description.placeholder"
      :create-namespace-override="true"
      :rules="{name: fvGetAndReportPathRules('metadata.name')}"
      @update:value="updateName"
    >
      <template #customize>
        <ClusterAppearance
          class="cluster-appearance col span-3"
          :name="k3kCluster.metadata.name"
          :current-cluster="value"
          :mode="mode"
        />
      </template>
    </NameNsDescription>
    <RcSection
      type="primary"
      mode="with-header"
      background="primary"
      :expandable="true"
      :title="t('k3k.sections.basics')"
    >
      <RcContentGroup>
        <InstallK3k
          v-model:parent-cluster="parentCluster"
          v-model:k3k-installed="k3kInstalled"
          :parent-cluster-display-annotation="parentClusterDisplayAnnotation"
          :mode="mode"
          :clusters="provClusters"
          :rules="{hostCluster: fvGetAndReportPathRules('parentCluster.id')}"
        />

        <ClusterPolicy
          ref="clusterPolicy"
          v-model:target-namespace="k3kCluster.metadata.namespace"
          v-model:policy="policy"
          :host-cluster="parentCluster"
          :k3k-installed="k3kInstalled"
          :mode="mode"
          :rules="{namespace:fvGetAndReportPathRules('metadata.namespace'), policy:fvGetAndReportPathRules('policyForValidation')}"
        />

        <div class="k3k-input-row">
          <LabeledSelect
            :value="k3kCluster.spec.version || defaultVersionLabel"
            label-key="k3k.k3sVersion.label"
            :options="k3sVersionOptions"
            :mode="mode"
            class="k3k-half"
            @update:value="updateVersion"
          />
        </div>

        <template
          v-if="!hasPolicy"
        >
          <Mode
            v-model:k3k-mode="k3kCluster.spec.mode"
            :mode="mode"
            :hcp-supported="supportsHcp"
            @update:k3k-mode="resetSync"
          />
        </template>
        <RcSection
          mode="with-header"
          :expandable="true"
          :expanded="false"
          type="secondary"
          :title="t('k3k.storage.title')"
        >
          <Storage
            v-model:storage-class-name="k3kCluster.spec.persistence.storageClassName"
            v-model:persistence-type="k3kCluster.spec.persistence.type"
            v-model:storage-request-size="k3kCluster.spec.persistence.storageRequestSize"
            :parent-cluster="parentCluster"
            :mode="mode"
          />
        </RcSection>
      </RcContentGroup>
    </RcSection>

    <RcSection
      v-if="!hasPolicy"
      mode="with-header"
      :expandable="true"
      :title="t('k3k.policy.tabs.resourceSync')"
    >
      <Sync
        v-if="isSharedMode"
        v-model:ingresses="k3kCluster.spec.sync.ingresses"
        v-model:priority-classes="k3kCluster.spec.sync.priorityClasses"
        v-model:storage-classes="k3kCluster.spec.sync.storageClasses"
        :mode="mode"
        :context="SYNC_CONTEXT.cluster"
      />
      <NotAllowed
        v-else
        :mode="k3kCluster.spec.mode"
        section="synchronization"
      />
    </RcSection>

    <RcSection
      class="mmb-2"
      mode="with-header"
      :expandable="true"
      :title="t('k3k.sections.serverAndAgents')"
    >
      <RcContentGroup>
        <RcSection
          mode="with-header"
          :expandable="true"
          :expanded="true"
          type="secondary"
          :title="t('k3k.servers.label')"
        >
          <RcContentGroup>
            <div class="k3k-input-row count-input">
              <LabeledInput
                v-model:value.number="k3kCluster.spec.servers"
                label-key="k3k.servers.number.label"
                :mode="mode"
              />
            </div>
            <RcSection
              mode="with-header"
              :expandable="true"
              :expanded="false"
              type="secondary"
              :title="t('k3k.servers.envVars.title')"
            >
              <RcKeyValue
                v-model:value="k3kCluster.spec.serverEnvs"
                key-name="name"
                :as-map="false"
                :mode="mode"
                :initial-empty-row="true"
                :read-allowed="false"
                :add-label="t('k3k.agents.envVars.addLabel')"
                add-icon="icon-plus"
                use-rc-button
              />
            </RcSection>
            <RcSection
              mode="with-header"
              :expandable="true"
              :expanded="false"
              type="secondary"
              :title="t('k3k.servers.serverArgs.label')"
            >
              <ArrayList
                v-model:value="k3kCluster.spec.serverArgs"
                :mode="mode"
                :read-allowed="false"
                :initial-empty-row="true"
                :add-label="t('k3k.servers.serverArgs.addLabel')"
                add-icon="icon-plus"
                use-rc-button
              />
            </RcSection>
          </RcContentGroup>
        </RcSection>

        <RcSection
          mode="with-header"
          :expandable="true"
          :expanded="!isHcpMode"
          type="secondary"
          :title="t('k3k.agents.label')"
        >
          <!-- k3k only runs agent pods in virtual and shared mode, and ignores the agent count in shared mode -->
          <RcContentGroup
            v-if="!isHcpMode"
          >
            <div
              v-if="isVirtualMode"
              class="k3k-input-row count-input"
            >
              <LabeledInput
                v-model:value.number="k3kCluster.spec.agents"
                label-key="k3k.agents.number.label"
                :mode="mode"
              />
            </div>

            <RcSection
              mode="with-header"
              :expandable="true"
              :expanded="false"
              type="secondary"
              :title="t('k3k.agents.envVars.title')"
            >
              <RcKeyValue
                v-model:value="k3kCluster.spec.agentEnvs"
                key-name="name"
                :as-map="false"
                :mode="mode"
                :read-allowed="false"
                :initial-empty-row="true"
                add-icon="icon-plus"
                use-rc-button
                :add-label="t('k3k.agents.envVars.addLabel')"
              />
            </RcSection>
          </RcContentGroup>
          <NotAllowed
            v-else
            :mode="k3kCluster.spec.mode"
            section="agents"
          />
        </RcSection>

        <div
          v-if="!hasPolicy"
          class="k3k-input-row"
        >
          <RcKeyValue
            v-model:value="k3kCluster.spec.nodeSelector"
            :initial-empty-row="true"
            :mode="mode"
            :read-allowed="false"
            :title="t('k3k.nodeSelector.label')"
            :add-label="t('k3k.nodeSelector.addLabel')"
            add-icon="icon-plus"
            use-rc-button
          >
            <template #title>
              <h3>{{ t('k3k.nodeSelector.label') }}</h3>
              <t
                raw
                :k="isHcpMode ? 'k3k.nodeSelector.hcpTooltip' : 'k3k.nodeSelector.tooltip'"
              />
            </template>
          </RcKeyValue>
        </div>
      </RcContentGroup>
    </RcSection>

    <RcSection
      v-if="!hasPolicy && supportsTopology"
      class="mmb-2"
      mode="with-header"
      :expandable="true"
      :title="t('k3k.policy.tabs.topology')"
    >
      <PolicyAffinity
        v-model:server-affinity="k3kCluster.spec.serverAffinity"
        v-model:agent-affinity="k3kCluster.spec.agentAffinity"
        :mode="mode"
        :k3k-mode="k3kCluster.spec.mode"
      />
    </RcSection>

    <RcSection
      class="mmb-2"
      mode="with-header"
      :expandable="true"
      :title="t('k3k.sections.networking')"
    >
      <Networking
        v-model:cluster-c-i-d-r="k3kCluster.spec.clusterCIDR"
        v-model:service-c-i-d-r="k3kCluster.spec.serviceCIDR"
        v-model:cluster-d-n-s="k3kCluster.spec.clusterDNS"
        v-model:tls-s-a-ns="k3kCluster.spec.tlsSANs"
        v-model:expose="k3kCluster.spec.expose"
        :virtual-cluster-mode="k3kCluster.spec.mode"
        :installed-version="k3kVersion"
        :rules="{
          expose: fvGetAndReportPathRules('k3kCluster.spec.expose'),
          ...(k3kCluster.spec.expose?.ingress ? {tlsSANs: fvGetAndReportPathRules('spec.tlsSANs')} : {})
        }"
        :mode="mode"
      />
    </RcSection>

    <RcSection
      v-if="canManageMembers"
      class="mmb-2"
      mode="with-header"
      :expandable="true"
      :expanded="false"
      :title="t('cluster.tabs.memberRoles')"
    >
      <RcContentGroup>
        <Banner
          v-if="isEdit"
          color="info"
        >
          {{ t('cluster.memberRoles.removeMessage') }}
        </Banner>
        <ClusterMembershipEditor
          :mode="mode"
          :parent-id="value.mgmt ? value.mgmt.id : null"
          :pending-update="membershipUpdate"
          @membership-update="onMembershipUpdate"
        />
      </RcContentGroup>
    </RcSection>

    <RcSection
      class="mmb-2"

      mode="with-header"
      :expandable="true"
      :title="t('k3k.sections.advanced')"
    >
      <RcContentGroup>
        <SecretMounts
          :mode="mode"
          :parent-cluster="parentCluster"
          :target-namespace="k3kCluster.metadata.namespace"
          :secret-mounts="k3kCluster.spec.secretMounts || []"
          @update:secret-mounts="k3kCluster.spec.secretMounts = $event"
        />
        <RcLabelsAndAnnotations
          v-model:value="localValue"
          :mode="mode"
          type="secondary"
          :expanded="false"
          :use-rc-button="true"
        />
      </RcContentGroup>
    </RcSection>
  </CruResource>
</template>

<style lang="scss" scoped>
  :deep(.centered) {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    justify-content: center;
  }

  .cluster-appearance {
    margin-right: 1.75%;
  }

  .count-input {
    width: 200px;
  }
</style>
