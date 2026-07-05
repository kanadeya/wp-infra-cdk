#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib';
import { WordPressSiteStack } from '../lib/wordpress-site-stack';

const app = new cdk.App();

function requiredContext(name: string): string {
  const value = app.node.tryGetContext(name);

  if (typeof value !== 'string' || value.trim() === '' || value.includes('example.com') || value.includes('xxxxxxxx')) {
    throw new Error(`Missing required CDK context: ${name}`);
  }

  return value;
}

function optionalNumberContext(name: string, defaultValue: number): number {
  const value = app.node.tryGetContext(name);

  if (value === undefined || value === null || value === '') {
    return defaultValue;
  }

  const parsed = Number(value);

  if (!Number.isFinite(parsed)) {
    throw new Error(`CDK context must be a number: ${name}`);
  }

  return parsed;
}

const projectName = app.node.tryGetContext('projectName') ?? 'wordpress-site';
const instanceType = app.node.tryGetContext('instanceType') ?? 't3.micro';
const vpcCidr = app.node.tryGetContext('vpcCidr') ?? '10.20.0.0/16';

new WordPressSiteStack(app, 'WordPressSiteStack', {
  env: {
    account: process.env.CDK_DEFAULT_ACCOUNT,
    region: process.env.CDK_DEFAULT_REGION ?? 'ap-northeast-1',
  },
  projectName,
  siteDomainName: requiredContext('siteDomainName'),
  certificateArn: requiredContext('certificateArn'),
  repositoryUrl: requiredContext('repositoryUrl'),
  cloudFrontPrefixListId: requiredContext('cloudFrontPrefixListId'),
  instanceType,
  rootVolumeSizeGiB: optionalNumberContext('rootVolumeSizeGiB', 30),
  vpcCidr,
});
