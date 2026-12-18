import { test } from 'node:test'
import assert from 'node:assert/strict'

/** 捕获到的模块定义：`lib/client.js` 在 import 时向 window.__ModuleLoader__ 注册自己。 */
let captured

globalThis.window = {
	__ModuleLoader__: { load: (definition) => { captured = definition } },
	location: { href: 'http://127.0.0.1:65154/' },
	addEventListener: () => {},
	removeEventListener: () => {},
}
try {
	await import('../lib/client.js')
} finally {
	delete globalThis.window
}

test('浏览器半边：模块工厂可执行，缺 React 时只降级不抛', () => {
	assert.ok(captured !== undefined, '客户端模块应当向 __ModuleLoader__ 注册自己')
	assert.equal(captured.id, 'dsh-clinepass-quota')

	const exported = captured.factory(() => {
		throw new Error('react is not seeded in this test')
	})
	assert.equal(exported.name, 'clinepass-quota')
	assert.deepEqual(exported.inject, ['slots'])
	assert.equal(typeof exported.apply, 'function')
	assert.equal(exported.SettingsSection, undefined, '设置页已移除，不再导出')
	assert.equal(typeof exported.HeaderQuotaBadge, 'function')

	const warnings = []
	exported.apply({ logger: { warn: (message) => warnings.push(message) } })
	assert.equal(warnings.length, 1)
	assert.match(warnings[0], /React 不可用/u)
})

test('apply 只注册会话标题栏徽章，不注册设置入口', () => {
	const fakeReact = {
		createElement: () => null,
		Fragment: Symbol('Fragment'),
		useState: () => [undefined, () => {}],
		useEffect: () => {},
		useCallback: (callback) => callback,
	}
	const exported = captured.factory((name) => {
		if (name === 'react') return fakeReact
		throw new Error(`unexpected require ${name}`)
	})

	const injected = []
	const registered = []
	const ctx = {
		logger: { warn: () => {} },
		slots: {
			inject: (key, callback) => {
				injected.push(key)
				callback()
			},
			register: (options, component) => {
				registered.push({ options, component })
				return () => {}
			},
		},
	}
	exported.apply(ctx)

	assert.deepEqual(injected, ['conversation.session.header.utilities'])
	assert.equal(registered.length, 1)
	assert.equal(registered[0].options.name, 'conversation.session.header.utilities')
	assert.equal(registered[0].options.id, 'clinepass-quota')
	assert.equal(registered[0].component, exported.HeaderQuotaBadge)
	assert.equal(injected.includes('settings.section'), false, '设置里不应再出现本插件入口')
})
