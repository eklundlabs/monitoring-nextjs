type Env = Record<string, string | undefined>;

export type Source = {
    app: string;
    env: string;
    release?: string;
    region?: string;
    host?: string;
};

function pick(env: Env, names: string[]): string | undefined {
    for (const name of names) {
        const value = env[name]?.trim();

        if (value) {
            return value;
        }
    }

    return undefined;
}

/**
 * Which app this is, in which environment, which release and where it runs.
 * Set the EKLUNDLABS_MONITORING_* variables to choose; otherwise they are read
 * from what the host provides. Nothing here depends on a particular host:
 * each one only fills in what it happens to know.
 */
export function detectSource(env: Env): Source {
    const renderEnv = env.RENDER ? (env.IS_PULL_REQUEST === 'true' ? 'preview' : 'production') : undefined;

    return {
        app: pick(env, ['EKLUNDLABS_MONITORING_APP', 'OTEL_SERVICE_NAME', 'npm_package_name']) ?? 'nextjs',
        env:
            pick(env, [
                'EKLUNDLABS_MONITORING_ENV',
                'VERCEL_ENV', // Vercel: production, preview, development
                'CONTEXT', // Netlify: production, deploy-preview, branch-deploy
                'RAILWAY_ENVIRONMENT_NAME',
            ]) ??
            renderEnv ??
            pick(env, ['NODE_ENV']) ??
            'production',
        release: pick(env, [
            'EKLUNDLABS_MONITORING_RELEASE',
            'VERCEL_GIT_COMMIT_SHA',
            'COMMIT_REF', // Netlify
            'RAILWAY_GIT_COMMIT_SHA',
            'RENDER_GIT_COMMIT',
            'CF_PAGES_COMMIT_SHA',
            'SOURCE_VERSION', // Heroku
            'FLY_IMAGE_REF',
            'GITHUB_SHA',
        ]),
        region: pick(env, ['EKLUNDLABS_MONITORING_REGION', 'VERCEL_REGION', 'FLY_REGION', 'RAILWAY_REPLICA_REGION', 'AWS_REGION']),
        host: pick(env, ['EKLUNDLABS_MONITORING_HOST', 'FLY_MACHINE_ID', 'RAILWAY_REPLICA_ID', 'RENDER_INSTANCE_ID', 'HOSTNAME']),
    };
}
