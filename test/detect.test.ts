import { describe, expect, it } from 'vitest';
import { detectSource } from '../src/detect.js';

describe('detectSource', () => {
    it('uses the variables you set over anything the host says', () => {
        expect(
            detectSource({
                EKLUNDLABS_MONITORING_APP: 'shop',
                EKLUNDLABS_MONITORING_ENV: 'staging',
                EKLUNDLABS_MONITORING_RELEASE: 'v2',
                VERCEL_ENV: 'production',
                VERCEL_GIT_COMMIT_SHA: 'abc',
            }),
        ).toMatchObject({ app: 'shop', env: 'staging', release: 'v2' });
    });

    it('reads Vercel', () => {
        expect(detectSource({ VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_SHA: 'abc', VERCEL_REGION: 'arn1', NODE_ENV: 'production' })).toEqual({
            app: 'nextjs',
            env: 'preview',
            release: 'abc',
            region: 'arn1',
            host: undefined,
        });
    });

    it('reads Netlify', () => {
        expect(detectSource({ CONTEXT: 'deploy-preview', COMMIT_REF: 'def', AWS_REGION: 'eu-north-1' })).toMatchObject({
            env: 'deploy-preview',
            release: 'def',
            region: 'eu-north-1',
        });
    });

    it('reads Render and Fly', () => {
        expect(detectSource({ RENDER: 'true', IS_PULL_REQUEST: 'true', RENDER_GIT_COMMIT: 'r1', RENDER_INSTANCE_ID: 'srv-1' })).toMatchObject({
            env: 'preview',
            release: 'r1',
            host: 'srv-1',
        });
        expect(detectSource({ FLY_REGION: 'arn', FLY_MACHINE_ID: 'm-1', FLY_IMAGE_REF: 'registry.fly.io/shop:deployment-1' })).toMatchObject({
            region: 'arn',
            host: 'm-1',
            release: 'registry.fly.io/shop:deployment-1',
        });
    });

    it('falls back to NODE_ENV and the container hostname on a plain server', () => {
        expect(detectSource({ NODE_ENV: 'production', HOSTNAME: 'c0ffee', npm_package_name: 'storefront' })).toEqual({
            app: 'storefront',
            env: 'production',
            release: undefined,
            region: undefined,
            host: 'c0ffee',
        });
    });

    it('ignores empty values', () => {
        expect(detectSource({ EKLUNDLABS_MONITORING_ENV: ' ', VERCEL_ENV: '' }).env).toBe('production');
    });
});
