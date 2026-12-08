// Ruby on Rails ecosystem coverage across manifests, migrations, adapters, imports, classification,
// and regression scoring.

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { ADAPTERS, detectAdapters } from '../src/adapters'
import { analyzeCommand } from '../src/classify'
import {
  buildRubyConstantIndex,
  buildRubyGraph,
  dependentsOf,
  extractImports,
  resolveRubyDependencies,
  resolveRubyImport,
  rubyTestSubject,
} from '../src/imports'
import { diffDependencies, isManifestFile, parseManifest } from '../src/manifests'
import { classifyMigrationSql, MIGRATION_PATH } from '../src/migrations'
import { assessRegression } from '../src/regression'

test('recognises and parses Gemfile and Gemfile.lock with dev groups and major bumps', () => {
  assert.equal(isManifestFile('Gemfile'), true)
  assert.equal(isManifestFile('engines/billing/Gemfile.lock'), true)

  const beforeGemfile = [
    "source 'https://rubygems.org'",
    "gem 'rails', '~> 7.2.0'",
    "gem 'sidekiq', require: false",
    'group :development, :test do',
    "  if ENV['CI']",
    "    gem 'rspec-rails', '~> 6.1'",
    '  end',
    'end',
    "gem 'rubocop', '~> 1.60', group: :development",
  ].join('\n')
  const afterGemfile = beforeGemfile.replace("'~> 7.2.0'", "'~> 8.0.0'")
  const parsedBefore = parseManifest('Gemfile', beforeGemfile)
  const parsedAfter = parseManifest('Gemfile', afterGemfile)

  assert.equal(parsedBefore.find((d) => d.name === 'rails')?.isDev, false)
  assert.equal(parsedBefore.find((d) => d.name === 'sidekiq')?.version, 'unpinned')
  assert.equal(parsedBefore.find((d) => d.name === 'rspec-rails')?.isDev, true)
  assert.equal(parsedBefore.find((d) => d.name === 'rubocop')?.isDev, true)

  const gemDiff = diffDependencies(parsedBefore, parsedAfter)
  assert.equal(gemDiff.changed[0]?.isMajor, true)

  const lockBefore = 'GEM\n  specs:\n    rails (7.2.1)\n      actionpack (= 7.2.1)\n'
  const lockAfter = 'GEM\n  specs:\n    rails (8.0.1)\n      actionpack (= 8.0.1)\n'
  const lockDiff = diffDependencies(
    parseManifest('Gemfile.lock', lockBefore),
    parseManifest('Gemfile.lock', lockAfter),
  )
  assert.equal(lockDiff.changed[0]?.name, 'rails')
  assert.equal(lockDiff.changed[0]?.isMajor, true)
})

test('detects ActiveRecord destructive and locking migration DSL while honoring reviewed:', () => {
  assert.equal(MIGRATION_PATH.test('db/migrate/20260401000000_update_users.rb'), true)
  const migration = [
    'class UpdateUsers < ActiveRecord::Migration[8.0]',
    '  def change',
    '    remove_column :users, :legacy_token, :string',
    '    drop_table :old_sessions # reviewed: drained',
    '    rename_column :users, :name, :full_name',
    '    change_column :users, :bio, :text',
    '    change_column_null :users, :email, false',
    '    add_column :users, :role, :string, null: false',
    '    add_index :users, :email',
    '    add_index :users, :slug, algorithm: :concurrently',
    '    add_column :users, :nick, :string, null: false, default: ""',
    '  end',
    'end',
  ].join('\n')

  const findings = classifyMigrationSql(migration)
  const rules = findings.map((f) => f.rule)
  assert.deepEqual(rules, [
    'remove-column',
    'rename-rails',
    'change-column',
    'change-column-null',
    'add-column-not-null',
    'add-index-not-concurrent',
  ])
  assert.equal(findings[0]?.severity, 'destructive')
  assert.equal(findings[5]?.severity, 'review')
})

test('detects Ruby adapter, RSpec/Minitest test files, and Rails check commands', () => {
  assert.deepEqual(detectAdapters(['Gemfile', 'app/models/user.rb']), ['ruby'])
  assert.equal(ADAPTERS.ruby.isTestFile('spec/models/user_spec.rb'), true)
  assert.equal(ADAPTERS.ruby.isTestFile('test/models/user_test.rb'), true)
  assert.equal(ADAPTERS.ruby.isTestFile('test/test_billing.rb'), true)
  assert.equal(ADAPTERS.ruby.isTestFile('spec/rails_helper.rb'), false)
  assert.equal(ADAPTERS.ruby.isTestFile('app/models/user.rb'), false)

  assert.deepEqual(analyzeCommand('bundle exec rspec spec/models/user_spec.rb').checks, ['test'])
  assert.deepEqual(analyzeCommand('bin/rails test').checks, ['test'])
  assert.deepEqual(analyzeCommand('bundle exec rubocop').checks, ['lint'])
  assert.deepEqual(analyzeCommand('bin/brakeman -q').checks, ['security'])
  assert.deepEqual(analyzeCommand('bundle audit check').checks, ['security'])
  assert.deepEqual(analyzeCommand('bundle exec srb tc').checks, ['typecheck'])
})

test('resolves Ruby requires, Zeitwerk constants, and Rails test subject conventions', () => {
  const files = new Map<string, string>([
    ['app/models/user.rb', 'class User < ApplicationRecord; ROLES = %w[admin]; end\n'],
    ['app/models/billing/invoice.rb', 'module Billing; class Invoice; end; end\n'],
    ['app/models/concerns/trackable.rb', 'module Trackable; end\n'],
    [
      'app/services/checkout_service.rb',
      "require_relative '../models/user'\nclass CheckoutService; def run; User::ROLES + [Billing::Invoice, Trackable]; end; end\n",
    ],
    ['spec/models/user_spec.rb', "require 'rails_helper'\nRSpec.describe 'Users' do; end\n"],
    [
      'spec/services/checkout_service_spec.rb',
      'RSpec.describe CheckoutService do; puts "#{User.name}"; end\n',
    ],
    ['test/models/billing/invoice_test.rb', 'class InvoiceTest < ActiveSupport::TestCase; end\n'],
    ['spec/rails_helper.rb', '# shared helper\n'],
  ])
  const known = new Set(files.keys())

  assert.deepEqual(extractImports('ruby', files.get('app/services/checkout_service.rb') ?? ''), [
    '../models/user',
  ])
  assert.equal(
    resolveRubyImport('app/services/checkout_service.rb', '../models/user', known),
    'app/models/user.rb',
  )
  assert.equal(
    resolveRubyImport('spec/models/user_spec.rb', 'rails_helper', known),
    'spec/rails_helper.rb',
  )
  assert.equal(rubyTestSubject('spec/models/user_spec.rb', known), 'app/models/user.rb')
  assert.equal(
    rubyTestSubject('test/models/billing/invoice_test.rb', known),
    'app/models/billing/invoice.rb',
  )

  const index = buildRubyConstantIndex(known)
  assert.deepEqual(
    resolveRubyDependencies(
      'app/services/checkout_service.rb',
      files.get('app/services/checkout_service.rb') ?? '',
      known,
      index,
    ).sort(),
    ['app/models/billing/invoice.rb', 'app/models/concerns/trackable.rb', 'app/models/user.rb'],
  )

  const graph = buildRubyGraph(files)
  const impacted = dependentsOf(graph, ['app/models/billing/invoice.rb'])
  assert.equal(impacted.has('app/services/checkout_service.rb'), true)
  assert.equal(impacted.has('spec/services/checkout_service_spec.rb'), true)
  assert.equal(impacted.has('test/models/billing/invoice_test.rb'), true)
})

test('scores Rails routes, schema.rb, and spec files accurately in assessRegression', () => {
  const schemaAndRoutes = assessRegression(['config/routes.rb', 'db/schema.rb'])
  assert.equal(schemaAndRoutes.level, 'full')
  const specsOnly = assessRegression(['spec/models/user_spec.rb', 'test/models/order_test.rb'])
  assert.equal(
    specsOnly.reasons.some((r) => r.includes('only test files changed')),
    true,
  )
})
