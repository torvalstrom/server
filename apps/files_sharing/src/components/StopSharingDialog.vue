<!--
  - SPDX-FileCopyrightText: 2026 Nextcloud GmbH and Nextcloud contributors
  - SPDX-License-Identifier: AGPL-3.0-or-later
-->

<template>
	<NcDialog
		:name="t('files_sharing', 'Stop sharing')"
		closeOnClickOutside
		@update:open="emit('close', false)">
		<p>
			{{ n('files_sharing', 'This share will be removed. The files and folders themselves are not changed.', 'These {count} shares will be removed. The files and folders themselves are not changed.', count, { count }) }}
		</p>
		<ul class="stop-sharing-dialog__list">
			<li v-for="item in items" :key="item.source">
				<strong>{{ item.name }}</strong>: {{ item.recipients.join(', ') }}
			</li>
		</ul>
		<template #actions>
			<NcButton @click="emit('close', false)">
				{{ t('files_sharing', 'Cancel') }}
			</NcButton>
			<NcButton variant="error" @click="emit('close', true)">
				{{ t('files_sharing', 'Stop sharing') }}
			</NcButton>
		</template>
	</NcDialog>
</template>

<script setup lang="ts">
import { n, t } from '@nextcloud/l10n'
import { computed } from 'vue'
import NcButton from '@nextcloud/vue/components/NcButton'
import NcDialog from '@nextcloud/vue/components/NcDialog'

const props = defineProps<{
	/** The nodes to stop sharing with the recipients of their shares */
	items: { source: string, name: string, recipients: string[] }[]
}>()

const emit = defineEmits<{
	(event: 'close', confirmed: boolean): void
}>()

const count = computed(() => props.items.reduce((total, item) => total + item.recipients.length, 0))
</script>

<style scoped lang="scss">
.stop-sharing-dialog__list {
	list-style: disc;
	margin-block: var(--default-grid-baseline);
	padding-inline-start: calc(4 * var(--default-grid-baseline));
}
</style>
