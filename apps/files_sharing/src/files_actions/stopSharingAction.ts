/*!
 * SPDX-FileCopyrightText: 2026 Nextcloud GmbH and Nextcloud contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import type { IFileAction, INode, IView } from '@nextcloud/files'
import type { OCSResponse } from '@nextcloud/typings/ocs'

import ShareOffSvg from '@mdi/svg/svg/share-off-outline.svg?raw'
import { getCurrentUser } from '@nextcloud/auth'
import axios from '@nextcloud/axios'
import { showInfo } from '@nextcloud/dialogs'
import { emit } from '@nextcloud/event-bus'
import { t } from '@nextcloud/l10n'
import { generateOcsUrl } from '@nextcloud/router'
import { isPublicShare } from '@nextcloud/sharing/public'
import { spawnDialog } from '@nextcloud/vue/functions/dialog'
import PQueue from 'p-queue'
import { defineAsyncComponent } from 'vue'
import { fileRequestViewId, sharedWithOthersViewId, sharesViewId, sharingByLinksViewId } from '../files_views/shares.ts'
import logger from '../services/logger.ts'
import { fetchNode } from '~/apps/files/src/services/WebdavClient.ts'

const StopSharingDialog = defineAsyncComponent(() => import('../components/StopSharingDialog.vue'))

const queue = new PQueue({ concurrency: 5 })

/** Views that list shares instead of files, so a node without shares disappears from them */
const shareViews = [sharesViewId, sharedWithOthersViewId, sharingByLinksViewId, fileRequestViewId]

interface OcsShare {
	id: string
	share_with?: string | null
	share_with_displayname?: string | null
}

/**
 * Get the share types of a node, both from a share view (array) and from a WebDAV listing (object)
 *
 * @param node - The node
 */
function getShareTypes(node: INode): number[] {
	return Object.values(node.attributes?.['share-types'] || {}).flat() as number[]
}

/**
 * Get all shares of the node itself, including the reshares of others
 *
 * @param node - The node owned by the current user
 */
async function getShares(node: INode): Promise<OcsShare[]> {
	const { data } = await axios.get<OCSResponse<OcsShare[]>>(generateOcsUrl('apps/files_sharing/api/v1/shares'), {
		params: {
			path: node.path,
			reshares: true,
		},
	})
	return data.ocs.data
}

/**
 * Remove all shares of the given nodes after one confirmation
 *
 * @param nodes - The nodes owned by the current user
 * @param view - The current view
 */
async function stopSharing(nodes: INode[], view: IView): Promise<(boolean | null)[]> {
	let sharesPerNode: OcsShare[][]
	try {
		sharesPerNode = await Promise.all(nodes.map(getShares))
	} catch (error) {
		logger.error('Error while loading the shares to remove', { error })
		return nodes.map(() => false)
	}

	if (sharesPerNode.every((shares) => shares.length === 0)) {
		showInfo(t('files_sharing', 'There are no shares to remove'))
		return nodes.map(() => null)
	}

	const confirmed = await spawnDialog(StopSharingDialog, {
		items: nodes.map((node, index) => ({
			source: node.source,
			name: node.displayname,
			recipients: sharesPerNode[index].map((share) => share.share_with_displayname || share.share_with || ''),
		})).filter(({ recipients }) => recipients.length > 0),
	})
	if (!confirmed) {
		return nodes.map(() => null)
	}

	return Promise.all(nodes.map(async (node, index) => {
		const results = await Promise.all(sharesPerNode[index].map((share) => queue.add(async () => {
			try {
				await axios.delete(generateOcsUrl('apps/files_sharing/api/v1/shares/{id}', { id: share.id }))
				return true
			} catch (error) {
				logger.error('Error while removing a share', { error, share, node })
				return false
			}
		})))

		if (results.includes(false)) {
			return false
		}

		if (shareViews.includes(view.id)) {
			emit('files:node:deleted', node)
			return true
		}

		try {
			emit('files:node:updated', await fetchNode(node.path))
		} catch (error) {
			logger.error('Error while reloading the node', { error, node })
		}
		return true
	}))
}

export const action: IFileAction = {
	id: 'stop-sharing',
	displayName: () => t('files_sharing', 'Stop sharing'),
	iconSvgInline: () => ShareOffSvg,

	enabled({ nodes }) {
		if (nodes.length === 0 || isPublicShare()) {
			return false
		}

		const uid = getCurrentUser()?.uid
		return nodes.every((node) => node.owner === uid && getShareTypes(node).length > 0)
	},

	async exec({ nodes, view }) {
		const [result] = await stopSharing(nodes.slice(0, 1), view)
		return result ?? null
	},

	async execBatch({ nodes, view }) {
		return stopSharing(nodes, view)
	},

	destructive: true,
	order: 90,
}
