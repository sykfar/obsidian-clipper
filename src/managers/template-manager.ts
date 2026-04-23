import { Template, Property, PropertyType } from '../types/types';
import { compressToUTF16, decompressFromUTF16 } from 'lz-string';
import browser from '../utils/browser-polyfill';
import { generalSettings } from '../utils/storage-utils';
import { addPropertyType } from './property-types-manager';

export let templates: Template[] = [];
export let editingTemplateIndex = -1;

const STORAGE_KEY_PREFIX = 'template_';
const TEMPLATE_LIST_KEY = 'template_list';
const CHUNK_SIZE = 8000;
const SIZE_WARNING_THRESHOLD = 6000;

export function setEditingTemplateIndex(index: number): void {
	editingTemplateIndex = index;
}

export async function loadTemplates(): Promise<Template[]> {
	try {
		const data = await browser.storage.sync.get(['template_list']);
		let templateIds = data.template_list as string[] || [];

		// Filter out any null or undefined values
		templateIds = templateIds.filter(id => id != null);

		if (templateIds.length > 0) {
			const loadedTemplates = await Promise.all(templateIds.map(async (id: string) => {
				try {
					const result = await browser.storage.sync.get(`template_${id}`);
					const compressedChunks = result[`template_${id}`] as string[];
					if (compressedChunks) {
						const decompressedData = decompressFromUTF16(compressedChunks.join(''));
						const template = JSON.parse(decompressedData);
						if (template && Array.isArray(template.properties)) {
							return template;
						}
					}
					console.warn(`Template ${id} is invalid or missing`);
					return null;
				} catch (error) {
					console.error(`Error parsing template ${id}:`, error);
					return null;
				}
			}));

			templates = loadedTemplates.filter((t: Template | null): t is Template => t !== null);
		}

		if (templates.length === 0) {
			console.log('No valid templates found, creating default template');
			const defaultTemplate = createDefaultTemplate();
			templates = [defaultTemplate];
			await saveTemplateSettings();
		}

		// After loading templates, update global property types
		await updateGlobalPropertyTypes(templates);

		return templates;
	} catch (error) {
		console.error('Error loading templates:', error);
		const defaultTemplate = createDefaultTemplate();
		templates = [defaultTemplate];
		await saveTemplateSettings();
		return templates;
	}
}

export async function saveTemplateSettings(): Promise<string[]> {
	const templateIds = templates.map(t => t.id);
	const warnings: string[] = [];
	const templateChunks: { [key: string]: string[] } = {};

	for (const template of templates) {
		if (!template.noteNameFormat || template.noteNameFormat.trim() === '') {
			warnings.push(`Warning: Template "${template.name}" has an empty note name format. Using default "{{title}}".`);
			template.noteNameFormat = '{{title}}';
		}

		const [chunks, warning] = await prepareTemplateForSave(template);
		templateChunks[STORAGE_KEY_PREFIX + template.id] = chunks;
		if (warning) {
			warnings.push(warning);
		}
	}

	try {
		await browser.storage.sync.set({ ...templateChunks, [TEMPLATE_LIST_KEY]: templateIds });
		console.log('Template settings saved');
		return warnings;
	} catch (error) {
		console.error('Error saving templates:', error);
		throw error;
	}
}

async function prepareTemplateForSave(template: Template): Promise<[string[], string | null]> {
	const compressedData = compressToUTF16(JSON.stringify(template));
	const chunks = [];
	for (let i = 0; i < compressedData.length; i += CHUNK_SIZE) {
		chunks.push(compressedData.slice(i, i + CHUNK_SIZE));
	}

	// Check if the template size is approaching the limit
	if (compressedData.length > SIZE_WARNING_THRESHOLD) {
		return [chunks, `Warning: Template "${template.name}" is ${(compressedData.length / 1024).toFixed(2)}KB, which is approaching the storage limit.`];
	}
	return [chunks, null];
}

// Helper to generate unique IDs for properties without calling Date.now() many times in a row
// (which can produce identical IDs when two calls land in the same millisecond).
function propertyId(): string {
	return Date.now().toString() + Math.random().toString(36).slice(2, 11);
}

export function createDefaultTemplate(): Template {
	// Vault META Clip: aligned with vault-structure.md frontmatter schema.
	// A web clip is a knowledge entry in the References category by default.
	// See project webclipper, ADR 0002 (clip-frontmatter-schema) for rationale.
	const projectSlug = 'webclipper';
	return {
		id: Date.now().toString() + Math.random().toString(36).slice(2, 11),
		name: 'META Clip',
		behavior: 'create',
		noteNameFormat: '{{title|safe_name}}',
		path: `02 Projekte/${projectSlug}/Knowledge/References`,
		noteContentFormat: '{{content}}',
		context: "",
		properties: [
			{ id: propertyId(), name: 'type', value: 'knowledge' },
			{ id: propertyId(), name: 'category', value: 'References' },
			{ id: propertyId(), name: 'project', value: projectSlug },
			{ id: propertyId(), name: 'status', value: 'active' },
			{ id: propertyId(), name: 'date', value: '{{date}}' },
			{ id: propertyId(), name: 'updated', value: '{{date}}' },
			{ id: propertyId(), name: 'tags', value: 'web-clip' },
			{ id: propertyId(), name: 'source_url', value: '{{url}}' },
			{ id: propertyId(), name: 'source_title', value: '{{title}}' },
			{ id: propertyId(), name: 'author', value: '{{author|split:", "|wikilink|join}}' },
			{ id: propertyId(), name: 'published', value: '{{published|date:"YYYY-MM-DD"}}' },
			{ id: propertyId(), name: 'excerpt', value: '{{description}}' },
			{ id: propertyId(), name: 'scope', value: 'project' },
			{ id: propertyId(), name: 'confidence', value: 'medium' },
			{ id: propertyId(), name: 'sources', value: '{{url}}' },
			{ id: propertyId(), name: 'related', value: '' }
		],
		triggers: []
	};
}

export function getEditingTemplateIndex(): number {
	return editingTemplateIndex;
}

export function getTemplates(): Template[] {
	return templates;
}

export function findTemplateById(id: string): Template | undefined {
	return templates.find(template => template.id === id);
}

export function duplicateTemplate(templateId: string): Template {
	const originalTemplate = templates.find(t => t.id === templateId);
	if (!originalTemplate) {
		throw new Error('Template not found');
	}

	const newTemplate: Template = JSON.parse(JSON.stringify(originalTemplate));
	newTemplate.id = Date.now().toString() + Math.random().toString(36).slice(2, 11);
	newTemplate.name = getUniqueTemplateName(originalTemplate.name);
	
	templates.unshift(newTemplate);
	return newTemplate;
}

function getUniqueTemplateName(baseName: string): string {
	const baseNameWithoutNumber = baseName.replace(/\s\d+$/, '');
	const existingNames = new Set(templates.map(t => t.name));
	let newName = baseNameWithoutNumber;
	let counter = 1;

	while (existingNames.has(newName)) {
		counter++;
		newName = `${baseNameWithoutNumber} ${counter}`;
	}

	return newName;
}

export async function deleteTemplate(templateId: string): Promise<boolean> {
	const index = templates.findIndex(t => t.id === templateId);
	console.log('Deleting template:', templateId);
	if (index !== -1) {
		// Remove from the templates array
		templates.splice(index, 1);
		setEditingTemplateIndex(-1);

		try {
			// Remove the template from storage
			await browser.storage.sync.remove(`template_${templateId}`);

			// Get the current template_list
			const data = await browser.storage.sync.get('template_list');
			let templateIds = data.template_list as string[] || [];

			// Remove the deleted template ID from the list
			templateIds = templateIds.filter(id => id !== templateId);

			// Update the template_list in storage
			await browser.storage.sync.set({ 'template_list': templateIds });

			console.log(`Template ${templateId} deleted successfully`);
			return true;
		} catch (error) {
			console.log('Error deleting template:', error);
			return false;
		}
	}
	console.log('Error deleting template');
	return false;
}

async function updateGlobalPropertyTypes(templates: Template[]): Promise<void> {
	const existingTypes = new Set(generalSettings.propertyTypes.map(p => p.name));
	const newTypes: PropertyType[] = [];

	const defaultTypes: { [key: string]: { type: string, defaultValue: string } } = {
		// Vault META schema (see webclipper ADR 0002)
		'type': { type: 'text', defaultValue: 'knowledge' },
		'category': { type: 'text', defaultValue: 'References' },
		'project': { type: 'text', defaultValue: 'webclipper' },
		'status': { type: 'text', defaultValue: 'active' },
		'date': { type: 'date', defaultValue: '{{date}}' },
		'updated': { type: 'date', defaultValue: '{{date}}' },
		'tags': { type: 'multitext', defaultValue: 'web-clip' },
		'source_url': { type: 'text', defaultValue: '{{url}}' },
		'source_title': { type: 'text', defaultValue: '{{title}}' },
		'author': { type: 'multitext', defaultValue: '{{author|split:", "|wikilink|join}}' },
		'published': { type: 'date', defaultValue: '{{published|date:"YYYY-MM-DD"}}' },
		'excerpt': { type: 'text', defaultValue: '{{description}}' },
		'scope': { type: 'text', defaultValue: 'project' },
		'confidence': { type: 'text', defaultValue: 'medium' },
		'sources': { type: 'multitext', defaultValue: '{{url}}' },
		'related': { type: 'multitext', defaultValue: '' },
		// Upstream legacy (kept so existing user templates still validate)
		'title': { type: 'text', defaultValue: '{{title}}' },
		'source': { type: 'text', defaultValue: '{{url}}' },
		'created': { type: 'date', defaultValue: '{{date}}' },
		'description': { type: 'text', defaultValue: '{{description}}' }
	};

	templates.forEach(template => {
		template.properties.forEach(property => {
			if (!existingTypes.has(property.name)) {
				const defaultType = defaultTypes[property.name] || { type: 'text', defaultValue: '' };
				newTypes.push({ 
					name: property.name, 
					type: defaultType.type,
					defaultValue: defaultType.defaultValue
				});
				existingTypes.add(property.name);
			}
		});
	});

	for (const newType of newTypes) {
		await addPropertyType(newType.name, newType.type, newType.defaultValue);
	}
}

export async function rebuildTemplateList(): Promise<void> {
	try {
		// Get all items in storage
		const allItems = await browser.storage.sync.get(null);
		
		// Filter for template keys and extract IDs
		const templateIds = Object.keys(allItems)
			.filter(key => key.startsWith('template_') && key !== 'template_list')
			.map(key => key.replace('template_', ''));

		console.log('Found template IDs:', templateIds);

		// Update the template_list in storage
		await browser.storage.sync.set({ 'template_list': templateIds });

		console.log('Template list rebuilt successfully');

		// Reload templates
		templates = await loadTemplates();

		console.log('Templates reloaded:', templates);
	} catch (error) {
		console.error('Error rebuilding template list:', error);
	}
}

export async function cleanupTemplateStorage(): Promise<void> {
	await rebuildTemplateList();
	await loadTemplates();
	console.log('Template storage cleaned up and rebuilt');
}
