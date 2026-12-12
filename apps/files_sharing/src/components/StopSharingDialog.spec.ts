/*!
 * SPDX-FileCopyrightText: 2026 Nextcloud GmbH and Nextcloud contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { mount } from '@vue/test-utils'
import { describe, expect, test } from 'vitest'
import StopSharingDialog from './StopSharingDialog.vue'

const stubs = {
	NcDialog: { template: '<div><slot /><slot name="actions" /></div>' },
	NcButton: { emits: ['click'], template: '<button @click="$emit(\'click\')"><slot /></button>' },
}

const items = [
	{ source: 'https://cloud.example.com/remote.php/dav/files/alice/foo.txt', name: 'foo.txt', recipients: ['Bob', '(Shared link)'] },
	{ source: 'https://cloud.example.com/remote.php/dav/files/alice/Photos', name: 'Photos', recipients: ['Carol'] },
]

describe('StopSharingDialog', () => {
	test('lists every node with the recipients of its shares', () => {
		const wrapper = mount(StopSharingDialog, { props: { items }, global: { stubs } })

		expect(wrapper.text()).toContain('These 3 shares will be removed.')
		expect(wrapper.findAll('li').map((li) => li.text())).toEqual(['foo.txt: Bob, (Shared link)', 'Photos: Carol'])
	})

	test('uses the singular for a single share', () => {
		const wrapper = mount(StopSharingDialog, { props: { items: [items[1]!] }, global: { stubs } })

		expect(wrapper.text()).toContain('This share will be removed.')
	})

	test('closes with true on confirm and false on cancel', async () => {
		const wrapper = mount(StopSharingDialog, { props: { items }, global: { stubs } })
		const button = (label: string) => wrapper.findAll('button').find((button) => button.text() === label)!

		await button('Stop sharing').trigger('click')
		await button('Cancel').trigger('click')

		expect(wrapper.emitted('close')).toEqual([[true], [false]])
	})
})
