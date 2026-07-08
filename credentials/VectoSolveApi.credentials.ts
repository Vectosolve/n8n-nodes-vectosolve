import type {
	IAuthenticateGeneric,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

export class VectoSolveApi implements ICredentialType {
	name = 'vectoSolveApi';

	displayName = 'VectoSolve API';

	documentationUrl = 'https://vectosolve.com/developers';

	properties: INodeProperties[] = [
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			required: true,
			description:
				'Your VectoSolve API key — it starts with "vs_". Create one in a few seconds at vectosolve.com/dashboard/api-keys (free VectoSolve account required). API operations consume the credits on your VectoSolve account.',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: {
				Authorization: '=Bearer {{$credentials.apiKey}}',
			},
		},
	};

	// NOTE: the connection test lives in the node (methods.credentialTest.vectoSolveApiTest,
	// wired via `testedBy`) because a VALID key is proven by an HTTP 400 response —
	// n8n's declarative credential test can't treat a 400 as success.
}
