/*!
 * SPDX-FileCopyrightText: 2026 Nextcloud GmbH and Nextcloud contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import type { IFolder, INode, IView } from '@nextcloud/files'

import axios from '@nextcloud/axios'
import * as eventBus from '@nextcloud/event-bus'
import { File, Permission } from '@nextcloud/files'
import { ShareType } from '@nextcloud/sharing'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { action } from './stopSharingAction.ts'

const mocks = vi.hoisted(() => ({
	spawnDialog: vi.fn(),
	showInfo: vi.fn(),
	isPublicShare: vi.fn(() => false),
	fetchNode: vi.fn(),
}))

vi.mock('@nextcloud/axios')
vi.mock('@nextcloud/auth', () => ({
	getCurrentUser: () => ({ uid: 'alice' }),
}))
vi.mock('@nextcloud/dialogs', () => ({ showInfo: mocks.showInfo }))
vi.mock('@nextcloud/sharing/public', () => ({ isPublicShare: mocks.isPublicShare }))
vi.mock('@nextcloud/vue/functions/dialog', () => ({ spawnDialog: mocks.spawnDialog }))
vi.mock('~/apps/files/src/services/WebdavClient.ts', () => ({ fetchNode: mocks.fetchNode }))
vi.mock('../services/logger.ts', () => ({
	default: { error: vi.fn() },
}))

const filesView = { id: 'files', name: 'Files' } as IView
const sharedWithOthersView = { id: 'sharingout', name: 'Shared with others' } as IView

/**
 * @param name - The file name
 * @param owner - The owner of the file
 * @param shareTypes - The share-types attribute
 */
function createFile(name: string, owner = 'alice', shareTypes: unknown = { 'share-type': [ShareType.User] }): File {
	return new File({
		id: name.length,
		source: `https://cloud.example.com/remote.php/dav/files/${owner}/${name}`,
		owner,
		mime: 'text/plain',
		permissions: Permission.ALL,
		root: `/files/${owner}`,
		attributes: { 'share-types': shareTypes },
	})
}

/**
 * @param nodes - The nodes the action is checked for
 * @param view - The current view
 */
function isEnabled(nodes: INode[], view = filesView): boolean {
	return action.enabled!({ nodes, view, folder: {} as IFolder, contents: [] })
}

/**
 * @param sharesByPath - The shares the OCS API returns per path
 */
function mockShares(sharesByPath: Record<string, object[]>) {
	vi.spyOn(axios, 'get').mockImplementation(async (_url, config) => ({
		data: { ocs: { data: sharesByPath[config!.params.path] ?? [] } },
	}))
}

describe('Stop sharing action enabled tests', () => {
	beforeEach(() => {
		mocks.isPublicShare.mockReturnValue(false)
	})

	test('Enabled for an own node with shares from a WebDAV listing', () => {
		expect(isEnabled([createFile('foo.txt')])).toBe(true)
	})

	test('Enabled for an own node in a share view', () => {
		const file = createFile('foo.txt', 'alice', [ShareType.User, ShareType.Link])
		expect(isEnabled([file], sharedWithOthersView)).toBe(true)
	})

	test('Disabled for a node shared with the current user', () => {
		expect(isEnabled([createFile('foo.txt', 'bob')])).toBe(false)
	})

	test('Disabled for an own node without shares', () => {
		expect(isEnabled([createFile('foo.txt', 'alice', null)])).toBe(false)
		expect(isEnabled([createFile('foo.txt', 'alice', { 'share-type': [] })])).toBe(false)
	})

	test('Disabled if one of the nodes is not shared', () => {
		expect(isEnabled([createFile('foo.txt'), createFile('bar.txt', 'alice', null)])).toBe(false)
	})

	test('Disabled without nodes', () => {
		expect(isEnabled([])).toBe(false)
	})

	test('Disabled on public shares', () => {
		mocks.isPublicShare.mockReturnValue(true)
		expect(isEnabled([createFile('foo.txt')])).toBe(false)
	})
})

describe('Stop sharing action execute tests', () => {
	beforeEach(() => {
		vi.resetAllMocks()
		vi.spyOn(axios, 'delete')
		vi.spyOn(eventBus, 'emit')
	})

	test('Removes all shares of a node after confirmation', async () => {
		const file = createFile('foo.txt', 'alice', { 'share-type': [ShareType.User, ShareType.Link] })
		mockShares({
			'/foo.txt': [
				{ id: '1', share_with: 'bob', share_with_displayname: 'Bob' },
				{ id: '2', share_with: null, share_with_displayname: '(Shared link)' },
			],
		})
		mocks.spawnDialog.mockResolvedValue(true)
		const reloaded = createFile('foo.txt', 'alice', null)
		mocks.fetchNode.mockResolvedValue(reloaded)

		const result = await action.exec({ nodes: [file], view: filesView, folder: {} as IFolder, contents: [] })

		expect(result).toBe(true)
		expect(axios.get).toHaveBeenCalledWith('http://nextcloud.local/ocs/v2.php/apps/files_sharing/api/v1/shares', {
			params: { path: '/foo.txt', reshares: true },
		})
		expect(mocks.spawnDialog).toHaveBeenCalledOnce()
		expect(mocks.spawnDialog.mock.calls[0][1]).toEqual({
			items: [{ source: file.source, name: 'foo.txt', recipients: ['Bob', '(Shared link)'] }],
		})
		expect(axios.delete).toHaveBeenCalledTimes(2)
		expect(axios.delete).toHaveBeenCalledWith('http://nextcloud.local/ocs/v2.php/apps/files_sharing/api/v1/shares/1')
		expect(axios.delete).toHaveBeenCalledWith('http://nextcloud.local/ocs/v2.php/apps/files_sharing/api/v1/shares/2')
		expect(mocks.fetchNode).toHaveBeenCalledWith('/foo.txt')
		expect(eventBus.emit).toHaveBeenCalledOnce()
		expect(eventBus.emit).toHaveBeenCalledWith('files:node:updated', reloaded)
	})

	test('Removes the node from a share view', async () => {
		const file = createFile('foo.txt', 'alice', [ShareType.User])
		mockShares({ '/foo.txt': [{ id: '1', share_with: 'bob', share_with_displayname: 'Bob' }] })
		mocks.spawnDialog.mockResolvedValue(true)

		const result = await action.exec({ nodes: [file], view: sharedWithOthersView, folder: {} as IFolder, contents: [] })

		expect(result).toBe(true)
		expect(mocks.fetchNode).not.toHaveBeenCalled()
		expect(eventBus.emit).toHaveBeenCalledOnce()
		expect(eventBus.emit).toHaveBeenCalledWith('files:node:deleted', file)
	})

	test('Still succeeds when the node cannot be reloaded', async () => {
		const file = createFile('foo.txt')
		mockShares({ '/foo.txt': [{ id: '1', share_with: 'bob', share_with_displayname: 'Bob' }] })
		mocks.spawnDialog.mockResolvedValue(true)
		mocks.fetchNode.mockRejectedValue(new Error('Mock error'))

		const result = await action.exec({ nodes: [file], view: filesView, folder: {} as IFolder, contents: [] })

		expect(result).toBe(true)
		expect(axios.delete).toHaveBeenCalledOnce()
		expect(eventBus.emit).not.toHaveBeenCalled()
	})

	test('Asks once for several nodes and lists every share', async () => {
		const foo = createFile('foo.txt')
		const bar = createFile('bar.txt')
		mockShares({
			'/foo.txt': [{ id: '1', share_with: 'bob', share_with_displayname: 'Bob' }],
			'/bar.txt': [{ id: '2', share_with: 'carol@example.com', share_with_displayname: null }],
		})
		mocks.spawnDialog.mockResolvedValue(true)
		mocks.fetchNode.mockImplementation(async (path: string) => createFile(path.slice(1), 'alice', null))

		const result = await action.execBatch!({ nodes: [foo, bar], view: filesView, folder: {} as IFolder, contents: [] })

		expect(result).toEqual([true, true])
		expect(mocks.spawnDialog).toHaveBeenCalledOnce()
		expect(mocks.spawnDialog.mock.calls[0][1]).toEqual({
			items: [
				{ source: foo.source, name: 'foo.txt', recipients: ['Bob'] },
				{ source: bar.source, name: 'bar.txt', recipients: ['carol@example.com'] },
			],
		})
		expect(axios.delete).toHaveBeenCalledTimes(2)
	})

	test('Does nothing when the confirmation is cancelled', async () => {
		const file = createFile('foo.txt')
		mockShares({ '/foo.txt': [{ id: '1', share_with: 'bob', share_with_displayname: 'Bob' }] })
		mocks.spawnDialog.mockResolvedValue(false)

		const result = await action.exec({ nodes: [file], view: filesView, folder: {} as IFolder, contents: [] })

		expect(result).toBe(null)
		expect(axios.delete).not.toHaveBeenCalled()
		expect(eventBus.emit).not.toHaveBeenCalled()
	})

	test('Reports the nodes whose shares could not all be removed', async () => {
		const foo = createFile('foo.txt')
		const bar = createFile('bar.txt')
		mockShares({
			'/foo.txt': [{ id: '1', share_with: 'bob', share_with_displayname: 'Bob' }],
			'/bar.txt': [{ id: '2', share_with: 'bob', share_with_displayname: 'Bob' }],
		})
		vi.spyOn(axios, 'delete').mockImplementation(async (url) => {
			if (url.endsWith('/2')) {
				throw new Error('Mock error')
			}
		})
		mocks.spawnDialog.mockResolvedValue(true)
		mocks.fetchNode.mockImplementation(async (path: string) => createFile(path.slice(1), 'alice', null))

		const result = await action.execBatch!({ nodes: [foo, bar], view: filesView, folder: {} as IFolder, contents: [] })

		expect(result).toEqual([true, false])
		expect(mocks.fetchNode).toHaveBeenCalledOnce()
		expect(mocks.fetchNode).toHaveBeenCalledWith('/foo.txt')
		expect(eventBus.emit).toHaveBeenCalledOnce()
	})

	test('Does not ask when there is nothing to remove', async () => {
		mockShares({})

		const result = await action.exec({ nodes: [createFile('foo.txt')], view: filesView, folder: {} as IFolder, contents: [] })

		expect(result).toBe(null)
		expect(mocks.showInfo).toHaveBeenCalledOnce()
		expect(mocks.spawnDialog).not.toHaveBeenCalled()
		expect(axios.delete).not.toHaveBeenCalled()
	})

	test('Fails without asking when the shares cannot be loaded', async () => {
		vi.spyOn(axios, 'get').mockRejectedValue(new Error('Mock error'))

		const result = await action.exec({ nodes: [createFile('foo.txt')], view: filesView, folder: {} as IFolder, contents: [] })

		expect(result).toBe(false)
		expect(mocks.spawnDialog).not.toHaveBeenCalled()
		expect(axios.delete).not.toHaveBeenCalled()
	})
})
