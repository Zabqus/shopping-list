export interface ListTemplate {
	id: string;
	name: string;
	icon: string;
	description: string;
	items: string[];
}

/** Gotowe zestawy dodawane jednym tapnięciem do bieżącej listy. */
export const LIST_TEMPLATES: ListTemplate[] = [
	{
		id: 'grill',
		name: 'Grill',
		icon: '🔥',
		description: 'Na ognisko albo balkon',
		items: [
			'kiełbasa',
			'karkówka',
			'bułki do grilla',
			'musztarda',
			'ketchup',
			'ogórki konserwowe',
			'chipsy',
			'węgiel',
			'podpałka',
			'piwo',
			'woda gazowana',
			'sałata'
		]
	},
	{
		id: 'wyjazd',
		name: 'Wyjazd',
		icon: '🚗',
		description: 'Prowiant w drogę',
		items: [
			'woda',
			'kanapki',
			'owoce',
			'batony',
			'chipsy',
			'soki',
			'chusteczki',
			'śmietany do kawy',
			'kawa rozpuszczalna',
			'herbata'
		]
	},
	{
		id: 'cotygodniowe',
		name: 'Cotygodniowe',
		icon: '🛒',
		description: 'Podstawy na tydzień',
		items: [
			'mleko',
			'chleb',
			'masło',
			'jajka',
			'ser żółty',
			'wędliny',
			'jogurt',
			'pomidory',
			'ogórki',
			'cebula',
			'ziemniaki',
			'makaron',
			'ryż',
			'kawa',
			'herbata',
			'papier toaletowy',
			'płyn do naczyń'
		]
	}
];
