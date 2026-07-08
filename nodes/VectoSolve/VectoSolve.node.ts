import type {
	IBinaryKeyData,
	ICredentialsDecrypted,
	ICredentialTestFunctions,
	IDataObject,
	IExecuteFunctions,
	INode,
	INodeCredentialTestResult,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
	IRequestOptions,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, NodeOperationError } from 'n8n-workflow';

const BASE_URL = 'https://vectosolve.com/api';
const API_KEYS_URL = 'https://vectosolve.com/dashboard/api-keys';

/** Map a Content-Type header to a sensible file extension for the binary attachment. */
function extensionFromMimeType(mimeType: string): string {
	const clean = mimeType.split(';')[0].trim().toLowerCase();
	const map: Record<string, string> = {
		'image/png': 'png',
		'image/jpeg': 'jpg',
		'image/jpg': 'jpg',
		'image/webp': 'webp',
		'image/svg+xml': 'svg',
	};
	return map[clean] ?? 'png';
}

/**
 * Turn a VectoSolve API error response into an honest, actionable NodeApiError.
 * Mapping mirrors the documented API contract (see https://vectosolve.com/developers):
 *   401/403 -> bad key, 402 -> insufficient credits, 422 refunded:true -> not charged,
 *   429 -> rate limited (retryable).
 */
function raiseApiError(node: INode, statusCode: number, body: IDataObject): never {
	const apiMessage = typeof body.error === 'string' ? body.error : undefined;

	let message: string;
	let description: string | undefined;

	if (statusCode === 401 || statusCode === 403) {
		message = 'VectoSolve rejected the API key';
		description = `Check the API key in your VectoSolve credential — it starts with "vs_". Create or copy a valid key at ${API_KEYS_URL}.`;
	} else if (statusCode === 402) {
		message = 'Insufficient credits — top up at vectosolve.com/business';
		description =
			apiMessage ??
			'Your VectoSolve account does not have enough credits for this operation.';
	} else if (statusCode === 422 && body.refunded === true) {
		message = apiMessage ?? 'The conversion came back empty';
		description =
			'You were not charged — the credits for this call were automatically refunded. Try a larger or higher-contrast source image.';
	} else if (statusCode === 429) {
		message = 'VectoSolve rate limit reached — this is temporary, retry in a moment';
		description =
			apiMessage ??
			'Too many requests. Enable "Retry On Fail" in this node\'s settings (with a few seconds of wait time) to retry automatically.';
	} else {
		message = apiMessage ?? `VectoSolve request failed (HTTP ${statusCode})`;
		description = undefined;
	}

	throw new NodeApiError(node, body as JsonObject, {
		message,
		description,
		httpCode: String(statusCode),
	});
}

/**
 * POST to the VectoSolve v1 API with Bearer auth, without throwing on HTTP error
 * status (simple:false), so we can map 402/422/429 to honest error messages.
 */
async function vectoSolveApiRequest(
	ctx: IExecuteFunctions,
	endpoint: string,
	payload: { formData?: IDataObject; body?: IDataObject },
): Promise<IDataObject> {
	const requestOptions: IRequestOptions = {
		method: 'POST',
		uri: `${BASE_URL}${endpoint}`,
		json: true,
		// resolve instead of throwing on 4xx/5xx, and give us the status code
		simple: false,
		resolveWithFullResponse: true,
		timeout: 180000,
	};
	if (payload.formData !== undefined) requestOptions.formData = payload.formData;
	if (payload.body !== undefined) requestOptions.body = payload.body;

	const response = (await ctx.helpers.requestWithAuthentication.call(
		ctx,
		'vectoSolveApi',
		requestOptions,
	)) as { statusCode?: number; body?: unknown };

	const statusCode = response?.statusCode ?? 0;
	let body: IDataObject = {};
	if (typeof response?.body === 'string') {
		try {
			body = JSON.parse(response.body) as IDataObject;
		} catch {
			body = { error: response.body };
		}
	} else if (response?.body !== null && typeof response?.body === 'object') {
		body = response.body as IDataObject;
	}

	if (statusCode >= 200 && statusCode < 300 && body.success !== false) {
		return body;
	}

	raiseApiError(ctx.getNode(), statusCode, body);
}

/**
 * Build the multipart form fields for endpoints that accept `file` OR `image_url`.
 */
async function buildImageFormData(ctx: IExecuteFunctions, itemIndex: number): Promise<IDataObject> {
	const inputSource = ctx.getNodeParameter('inputSource', itemIndex) as string;

	if (inputSource === 'url') {
		const imageUrl = (ctx.getNodeParameter('imageUrl', itemIndex) as string).trim();
		if (!imageUrl) {
			throw new NodeOperationError(ctx.getNode(), 'Image URL is empty', { itemIndex });
		}
		return { image_url: imageUrl };
	}

	const binaryPropertyName = ctx.getNodeParameter('binaryPropertyName', itemIndex) as string;
	const binaryData = ctx.helpers.assertBinaryData(itemIndex, binaryPropertyName);
	const buffer = await ctx.helpers.getBinaryDataBuffer(itemIndex, binaryPropertyName);

	return {
		file: {
			value: buffer,
			options: {
				filename: binaryData.fileName ?? 'image.png',
				contentType: binaryData.mimeType ?? 'image/png',
			},
		},
	};
}

export class VectoSolve implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'VectoSolve',
		name: 'vectoSolve',
		icon: 'file:vectosolve.svg',
		group: ['transform'],
		version: 1,
		subtitle: '={{$parameter["operation"]}}',
		description:
			'Vectorize images to SVG/DXF, remove backgrounds, upscale images, and generate SVGs from text with VectoSolve',
		defaults: {
			name: 'VectoSolve',
		},
		// String literals (not the NodeConnectionType enum/const) so the compiled
		// JS has no runtime dependency on newer n8n-workflow exports.
		inputs: ['main'],
		outputs: ['main'],
		credentials: [
			{
				name: 'vectoSolveApi',
				required: true,
				testedBy: 'vectoSolveApiTest',
			},
		],
		properties: [
			{
				displayName: 'Resource',
				name: 'resource',
				type: 'options',
				noDataExpression: true,
				options: [
					{
						name: 'Image',
						value: 'image',
					},
				],
				default: 'image',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: {
					show: {
						resource: ['image'],
					},
				},
				options: [
					{
						name: 'Generate SVG',
						value: 'generateSvg',
						description: 'Create a brand-new SVG image from a text description',
						action: 'Generate an SVG from a text prompt',
					},
					{
						name: 'Remove Background',
						value: 'removeBackground',
						description: 'Remove the background from an image (returns a transparent PNG)',
						action: 'Remove the background from an image',
					},
					{
						name: 'Upscale Image',
						value: 'upscale',
						description: 'Enlarge an image with crisp AI upscaling',
						action: 'Upscale an image',
					},
					{
						name: 'Vectorize Image',
						value: 'vectorize',
						description:
							'Turn a photo, logo, or drawing into a clean SVG vector (optionally with a DXF file for laser/CNC machines)',
						action: 'Vectorize an image to SVG',
					},
				],
				default: 'vectorize',
			},

			// ----------------------------------------------------------
			//   Image input (vectorize / removeBackground / upscale)
			// ----------------------------------------------------------
			{
				displayName: 'Image Input',
				name: 'inputSource',
				type: 'options',
				displayOptions: {
					show: {
						resource: ['image'],
						operation: ['vectorize', 'removeBackground', 'upscale'],
					},
				},
				options: [
					{
						name: 'Binary File',
						value: 'binary',
						description: 'Use an image file coming from a previous node (e.g. HTTP Request, Read Binary File, Google Drive)',
					},
					{
						name: 'Image URL',
						value: 'url',
						description: 'Let VectoSolve fetch the image from a public URL',
					},
				],
				default: 'binary',
				description: 'Where the image to process comes from',
			},
			{
				displayName: 'Input Binary Field',
				name: 'binaryPropertyName',
				type: 'string',
				default: 'data',
				required: true,
				displayOptions: {
					show: {
						resource: ['image'],
						operation: ['vectorize', 'removeBackground', 'upscale'],
						inputSource: ['binary'],
					},
				},
				description: 'Name of the binary field on the incoming item that contains the image (usually "data"). PNG, JPG, or WEBP up to 25 MB.',
			},
			{
				displayName: 'Image URL',
				name: 'imageUrl',
				type: 'string',
				default: '',
				required: true,
				placeholder: 'https://example.com/image.png',
				displayOptions: {
					show: {
						resource: ['image'],
						operation: ['vectorize', 'removeBackground', 'upscale'],
						inputSource: ['url'],
					},
				},
				description: 'Publicly accessible URL of the image to process',
			},

			// ----------------------------------------------------------
			//   Vectorize options
			// ----------------------------------------------------------
			{
				displayName: 'Mode',
				name: 'mode',
				type: 'options',
				displayOptions: {
					show: {
						resource: ['image'],
						operation: ['vectorize'],
					},
				},
				options: [
					{
						name: 'Standard',
						value: 'standard',
						description: 'Balanced result for general use (web, print, design tools)',
					},
					{
						name: 'Laser',
						value: 'laser',
						description: 'Output tuned for laser cutting and engraving',
					},
					{
						name: 'Cricut',
						value: 'cricut',
						description: 'Cut-ready shapes for Cricut and vinyl cutters',
					},
					{
						name: 'Embroidery',
						value: 'embroidery',
						description: 'Simplified shapes suited to embroidery digitizing',
					},
				],
				default: 'standard',
				description: 'Tunes the post-processing for the machine or use case the SVG is meant for',
			},
			{
				displayName: 'Output Format',
				name: 'outputFormat',
				type: 'options',
				displayOptions: {
					show: {
						resource: ['image'],
						operation: ['vectorize'],
					},
				},
				options: [
					{
						name: 'SVG',
						value: 'svg',
						description: 'Scalable vector graphic — works everywhere',
					},
					{
						name: 'SVG + DXF',
						value: 'dxf',
						description: 'Additionally return a DXF file for laser cutters and CNC machines (attached as a second binary field named "dxf")',
					},
				],
				default: 'svg',
			},

			// ----------------------------------------------------------
			//   Generate SVG
			// ----------------------------------------------------------
			{
				displayName: 'Prompt',
				name: 'prompt',
				type: 'string',
				default: '',
				required: true,
				typeOptions: {
					rows: 2,
				},
				placeholder: 'e.g. A minimalist mountain logo with a rising sun',
				displayOptions: {
					show: {
						resource: ['image'],
						operation: ['generateSvg'],
					},
				},
				description: 'Describe the image you want — the more specific, the better the result',
			},
			{
				displayName: 'Style',
				name: 'style',
				type: 'options',
				displayOptions: {
					show: {
						resource: ['image'],
						operation: ['generateSvg'],
					},
				},
				options: [
					{ name: 'Vector Illustration (Default)', value: 'vector_illustration' },
					{ name: 'Bold Stroke', value: 'vector_illustration/bold_stroke' },
					{ name: 'Colored Stencil', value: 'vector_illustration/colored_stencil' },
					{ name: 'Engraving', value: 'vector_illustration/engraving' },
					{ name: 'Line Art', value: 'vector_illustration/line_art' },
					{ name: 'Linocut', value: 'vector_illustration/linocut' },
					{ name: 'Mosaic', value: 'vector_illustration/mosaic' },
					{ name: 'Thin Lines', value: 'vector_illustration/thin' },
				],
				default: 'vector_illustration',
				description: 'Visual style of the generated SVG',
			},
			{
				displayName: 'Size',
				name: 'size',
				type: 'options',
				displayOptions: {
					show: {
						resource: ['image'],
						operation: ['generateSvg'],
					},
				},
				options: [
					{ name: 'Square (1024 × 1024)', value: '1024x1024' },
					{ name: 'Portrait (1024 × 1536)', value: '1024x1536' },
					{ name: 'Landscape (1536 × 1024)', value: '1536x1024' },
				],
				default: '1024x1024',
			},

			// ----------------------------------------------------------
			//   Shared options
			// ----------------------------------------------------------
			{
				displayName: 'Options',
				name: 'options',
				type: 'collection',
				placeholder: 'Add option',
				default: {},
				displayOptions: {
					show: {
						resource: ['image'],
					},
				},
				options: [
					{
						displayName: 'Output Binary Field',
						name: 'outputBinaryField',
						type: 'string',
						default: 'data',
						description: 'Name of the binary field the result file is written to',
					},
				],
			},
		],
	};

	methods = {
		credentialTest: {
			/**
			 * Zero-cost key validation. VectoSolve has no dedicated validation endpoint,
			 * but every v1 route validates the API key BEFORE parsing input or touching
			 * credits. So an intentionally incomplete urlencoded POST to /v1/vectorize:
			 *   - invalid key -> 401
			 *   - valid key   -> 400 "Missing required parameter" (before any deduction)
			 *   - 429         -> rate limiter keys on the API key id, so it also proves
			 *                    the key is valid.
			 * Nothing is ever charged by this test.
			 */
			async vectoSolveApiTest(
				this: ICredentialTestFunctions,
				credential: ICredentialsDecrypted,
			): Promise<INodeCredentialTestResult> {
				const apiKey = ((credential.data?.apiKey as string) ?? '').trim();

				if (!apiKey.startsWith('vs_')) {
					return {
						status: 'Error',
						message: `This does not look like a VectoSolve API key (it should start with "vs_"). Create one at ${API_KEYS_URL}.`,
					};
				}

				let statusCode = 0;
				try {
					const response = (await this.helpers.request({
						method: 'POST',
						uri: `${BASE_URL}/v1/vectorize`,
						headers: {
							Authorization: `Bearer ${apiKey}`,
							'content-type': 'application/x-www-form-urlencoded',
						},
						body: 'ping=n8n-connection-test',
						simple: false,
						resolveWithFullResponse: true,
						timeout: 30000,
					} as IRequestOptions)) as { statusCode?: number };
					statusCode = response?.statusCode ?? 200;
				} catch (error) {
					statusCode =
						(error as { statusCode?: number; httpCode?: number }).statusCode ??
						(error as { httpCode?: number }).httpCode ??
						0;
					if (statusCode === 0) {
						return {
							status: 'Error',
							message: `Could not reach VectoSolve: ${(error as Error).message}`,
						};
					}
				}

				if (statusCode === 401 || statusCode === 403) {
					return {
						status: 'Error',
						message: `VectoSolve rejected this API key. Create or copy a valid key (it starts with "vs_") at ${API_KEYS_URL} and try again.`,
					};
				}

				// 400 ("Missing required parameter") and 429 (rate limited AFTER key
				// lookup) both prove the key is valid. A 2xx would too, defensively.
				if (statusCode === 400 || statusCode === 429 || (statusCode >= 200 && statusCode < 300)) {
					return { status: 'OK', message: 'API key is valid' };
				}

				return {
					status: 'Error',
					message: `Could not verify the API key — VectoSolve responded with HTTP ${statusCode}. Please try again in a minute.`,
				};
			},
		},
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];

		for (let i = 0; i < items.length; i++) {
			try {
				const operation = this.getNodeParameter('operation', i) as string;
				const options = this.getNodeParameter('options', i, {}) as IDataObject;
				const outputField = (options.outputBinaryField as string) || 'data';

				let json: IDataObject = {};
				const binary: IBinaryKeyData = {};

				if (operation === 'vectorize') {
					const mode = this.getNodeParameter('mode', i) as string;
					const outputFormat = this.getNodeParameter('outputFormat', i) as string;

					const formData = await buildImageFormData(this, i);
					formData.mode = mode;
					formData.output_format = outputFormat;

					const responseBody = await vectoSolveApiRequest(this, '/v1/vectorize', { formData });
					const data = (responseBody.data ?? {}) as IDataObject;

					if (typeof data.svg !== 'string' || data.svg.length === 0) {
						throw new NodeApiError(this.getNode(), responseBody as JsonObject, {
							message: 'VectoSolve returned no SVG content',
						});
					}

					binary[outputField] = await this.helpers.prepareBinaryData(
						Buffer.from(data.svg, 'utf8'),
						'vectorized.svg',
						'image/svg+xml',
					);
					if (typeof data.dxf === 'string' && data.dxf.length > 0) {
						binary.dxf = await this.helpers.prepareBinaryData(
							Buffer.from(data.dxf, 'utf8'),
							'vectorized.dxf',
							'application/dxf',
						);
					}

					json = {
						svg_url: data.svg_url,
						format: data.format,
						mode: data.mode,
						processing_time_ms: data.processing_time_ms,
						credits: responseBody.credits,
					};
				} else if (operation === 'removeBackground' || operation === 'upscale') {
					const endpoint = operation === 'removeBackground' ? '/v1/remove-bg' : '/v1/upscale';
					const formData = await buildImageFormData(this, i);

					const responseBody = await vectoSolveApiRequest(this, endpoint, { formData });
					const data = (responseBody.data ?? {}) as IDataObject;
					const resultUrl = data.image_url as string | undefined;

					if (!resultUrl) {
						throw new NodeApiError(this.getNode(), responseBody as JsonObject, {
							message: 'VectoSolve returned no result image URL',
						});
					}

					// The result URL is signed and expires after ~1 hour, so download
					// the file right away and attach it as binary data.
					const download = await this.helpers.httpRequest({
						method: 'GET',
						url: resultUrl,
						encoding: 'arraybuffer',
						returnFullResponse: true,
						timeout: 120000,
					});
					const contentType =
						((download.headers as IDataObject)['content-type'] as string) ?? 'image/png';
					const fileBase = operation === 'removeBackground' ? 'background-removed' : 'upscaled';
					const fileName = `${fileBase}.${extensionFromMimeType(contentType)}`;

					binary[outputField] = await this.helpers.prepareBinaryData(
						Buffer.from(download.body as ArrayBuffer),
						fileName,
						contentType.split(';')[0].trim(),
					);

					json = {
						image_url: resultUrl,
						image_url_note: 'Signed link, expires after about 1 hour — the file itself is attached as binary data',
						format: data.format,
						processing_time_ms: data.processing_time_ms,
						credits: responseBody.credits,
					};
				} else if (operation === 'generateSvg') {
					const prompt = (this.getNodeParameter('prompt', i) as string).trim();
					const style = this.getNodeParameter('style', i) as string;
					const size = this.getNodeParameter('size', i) as string;

					if (prompt.length < 3) {
						throw new NodeOperationError(
							this.getNode(),
							'Prompt must be at least 3 characters',
							{ itemIndex: i },
						);
					}

					const responseBody = await vectoSolveApiRequest(this, '/v1/generate-svg', {
						body: { prompt, style, size },
					});
					const data = (responseBody.data ?? {}) as IDataObject;

					if (typeof data.svg !== 'string' || data.svg.length === 0) {
						throw new NodeApiError(this.getNode(), responseBody as JsonObject, {
							message: 'VectoSolve returned no SVG content',
						});
					}

					binary[outputField] = await this.helpers.prepareBinaryData(
						Buffer.from(data.svg, 'utf8'),
						'generated.svg',
						'image/svg+xml',
					);

					json = {
						svg_url: data.svg_url,
						prompt,
						style,
						size,
						credits: responseBody.credits,
					};
				} else {
					throw new NodeOperationError(this.getNode(), `Unknown operation "${operation}"`, {
						itemIndex: i,
					});
				}

				returnData.push({
					json,
					binary,
					pairedItem: { item: i },
				});
			} catch (error) {
				if (this.continueOnFail()) {
					returnData.push({
						json: { error: (error as Error).message },
						pairedItem: { item: i },
					});
					continue;
				}
				throw error;
			}
		}

		return [returnData];
	}
}
