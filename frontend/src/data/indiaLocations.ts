/**
 * Complete India States & Union Territories with Official CBIC GST State Codes
 * Total: 28 States + 8 Union Territories = 36 active entries
 */

export interface StateUT {
  code: string;         // 2-digit GST State Code (01-38)
  name: string;         // Official State/UT name
  type: 'state' | 'ut'; // Classification
  cities: string[];     // Major cities and district headquarters
  capital?: string;     // Capital city
}

export const INDIA_STATES_UTS: StateUT[] = [
  {
    code: '01',
    name: 'Jammu and Kashmir',
    type: 'ut',
    capital: 'Srinagar (Summer), Jammu (Winter)',
    cities: [
      'Srinagar', 'Jammu', 'Anantnag', 'Baramulla', 'Udhampur', 'Kathua',
      'Samba', 'Reasi', 'Doda', 'Kishtwar', 'Ramban', 'Poonch', 'Rajouri',
      'Kupwara', 'Bandipora', 'Ganderbal', 'Kulgam', 'Shopian', 'Pulwama', 'Budgam',
    ],
  },
  {
    code: '02',
    name: 'Himachal Pradesh',
    type: 'state',
    capital: 'Shimla',
    cities: [
      'Shimla', 'Dharamshala', 'Solan', 'Mandi', 'Kullu', 'Hamirpur',
      'Una', 'Bilaspur', 'Chamba', 'Kangra', 'Kinnaur', 'Lahaul and Spiti',
      'Sirmaur', 'Baddi', 'Palampur',
    ],
  },
  {
    code: '03',
    name: 'Punjab',
    type: 'state',
    capital: 'Chandigarh',
    cities: [
      'Ludhiana', 'Amritsar', 'Jalandhar', 'Patiala', 'Bathinda', 'Mohali',
      'Firozpur', 'Batala', 'Pathankot', 'Moga', 'Hoshiarpur', 'Kapurthala',
      'Sangrur', 'Barnala', 'Fatehgarh Sahib', 'Muktsar', 'Faridkot',
      'Fazilka', 'Rupnagar', 'SBS Nagar', 'Tarn Taran', 'Malerkotla',
    ],
  },
  {
    code: '04',
    name: 'Chandigarh',
    type: 'ut',
    capital: 'Chandigarh',
    cities: ['Chandigarh'],
  },
  {
    code: '05',
    name: 'Uttarakhand',
    type: 'state',
    capital: 'Dehradun',
    cities: [
      'Dehradun', 'Haridwar', 'Roorkee', 'Haldwani', 'Rudrapur', 'Kashipur',
      'Rishikesh', 'Nainital', 'Almora', 'Pithoragarh', 'Uttarkashi',
      'Chamoli', 'Rudraprayag', 'Tehri Garhwal', 'Pauri Garhwal',
      'Bageshwar', 'Champawat',
    ],
  },
  {
    code: '06',
    name: 'Haryana',
    type: 'state',
    capital: 'Chandigarh',
    cities: [
      'Gurugram', 'Faridabad', 'Panipat', 'Ambala', 'Yamunanagar', 'Rohtak',
      'Hisar', 'Karnal', 'Sonipat', 'Panchkula', 'Bhiwani', 'Sirsa', 'Jind',
      'Kaithal', 'Kurukshetra', 'Mahendragarh', 'Rewari', 'Palwal',
      'Charkhi Dadri', 'Nuh', 'Fatehabad', 'Jhajjar',
    ],
  },
  {
    code: '07',
    name: 'Delhi',
    type: 'ut',
    capital: 'New Delhi',
    cities: [
      'New Delhi', 'North Delhi', 'South Delhi', 'East Delhi', 'West Delhi',
      'Central Delhi', 'North East Delhi', 'North West Delhi',
      'South West Delhi', 'South East Delhi', 'Shahdara',
    ],
  },
  {
    code: '08',
    name: 'Rajasthan',
    type: 'state',
    capital: 'Jaipur',
    cities: [
      'Jaipur', 'Jodhpur', 'Kota', 'Bikaner', 'Udaipur', 'Ajmer', 'Bhilwara',
      'Alwar', 'Bharatpur', 'Sikar', 'Pali', 'Sri Ganganagar', 'Tonk',
      'Sawai Madhopur', 'Nagaur', 'Jhunjhunu', 'Barmer', 'Churu', 'Dausa',
      'Hanumangarh', 'Jaisalmer', 'Jalore', 'Karauli', 'Pratapgarh',
      'Rajsamand', 'Dungarpur', 'Banswara', 'Chittorgarh', 'Bundi', 'Baran', 'Jhalawar',
    ],
  },
  {
    code: '09',
    name: 'Uttar Pradesh',
    type: 'state',
    capital: 'Lucknow',
    cities: [
      'Lucknow', 'Kanpur', 'Ghaziabad', 'Agra', 'Varanasi', 'Meerut',
      'Prayagraj', 'Bareilly', 'Moradabad', 'Aligarh', 'Saharanpur', 'Noida',
      'Greater Noida', 'Firozabad', 'Jhansi', 'Gorakhpur', 'Muzaffarnagar',
      'Mathura', 'Shahjahanpur', 'Rampur', 'Farrukhabad', 'Hapur', 'Etawah',
      'Mirzapur', 'Bulandshahr', 'Sambhal', 'Amroha', 'Hardoi', 'Unnao',
      'Sitapur', 'Lakhimpur Kheri', 'Azamgarh', 'Ballia', 'Jaunpur',
      'Ghazipur', 'Mau', 'Deoria', 'Kushinagar', 'Maharajganj',
      'Siddharthnagar', 'Basti', 'Sant Kabir Nagar', 'Gonda', 'Balrampur',
      'Bahraich', 'Shravasti', 'Barabanki', 'Ayodhya', 'Ambedkar Nagar',
      'Sultanpur', 'Pratapgarh', 'Raebareli', 'Amethi', 'Kaushambi',
      'Fatehpur', 'Kannauj', 'Auraiya', 'Mainpuri', 'Etah', 'Kasganj',
      'Hathras', 'Baghpat', 'Bijnor', 'Pilibhit', 'Budaun', 'Gautam Buddha Nagar',
    ],
  },
  {
    code: '10',
    name: 'Bihar',
    type: 'state',
    capital: 'Patna',
    cities: [
      'Patna', 'Gaya', 'Bhagalpur', 'Muzaffarpur', 'Purnia', 'Darbhanga',
      'Bihar Sharif', 'Arrah', 'Begusarai', 'Katihar', 'Munger', 'Saharsa',
      'Sasaram', 'Hajipur', 'Dehri', 'Madhubani', 'Sitamarhi', 'Bettiah',
      'Motihari', 'Siwan', 'Chhapra', 'Samastipur', 'Nawada', 'Jehanabad',
      'Aurangabad', 'Nalanda', 'Sheikhpura', 'Lakhisarai', 'Jamui',
      'Khagaria', 'Supaul', 'Madhepura', 'Araria', 'Kishanganj', 'Banka', 'Buxar',
    ],
  },
  {
    code: '11',
    name: 'Sikkim',
    type: 'state',
    capital: 'Gangtok',
    cities: ['Gangtok', 'Namchi', 'Mangan', 'Gyalshing', 'Soreng', 'Pakyong'],
  },
  {
    code: '12',
    name: 'Arunachal Pradesh',
    type: 'state',
    capital: 'Itanagar',
    cities: [
      'Itanagar', 'Naharlagun', 'Pasighat', 'Tezu', 'Ziro', 'Bomdila',
      'Tawang', 'Seppa', 'Daporijo', 'Aalo', 'Yingkiong', 'Roing', 'Anini',
      'Hawai', 'Khonsa', 'Longding', 'Namsai',
    ],
  },
  {
    code: '13',
    name: 'Nagaland',
    type: 'state',
    capital: 'Kohima',
    cities: [
      'Kohima', 'Dimapur', 'Mokokchung', 'Tuensang', 'Wokha', 'Mon', 'Phek',
      'Zunheboto', 'Longleng', 'Kiphire', 'Noklak', 'Shamator', 'Tseminyu',
      'Chumoukedima', 'Niuland',
    ],
  },
  {
    code: '14',
    name: 'Manipur',
    type: 'state',
    capital: 'Imphal',
    cities: [
      'Imphal', 'Thoubal', 'Bishnupur', 'Churachandpur', 'Chandel', 'Ukhrul',
      'Senapati', 'Tamenglong', 'Jiribam', 'Kakching', 'Kamjong', 'Noney',
      'Pherzawl', 'Tengnoupal',
    ],
  },
  {
    code: '15',
    name: 'Mizoram',
    type: 'state',
    capital: 'Aizawl',
    cities: [
      'Aizawl', 'Lunglei', 'Saiha', 'Champhai', 'Kolasib', 'Serchhip',
      'Lawngtlai', 'Mamit', 'Hnahthial', 'Saitual', 'Khawzawl',
    ],
  },
  {
    code: '16',
    name: 'Tripura',
    type: 'state',
    capital: 'Agartala',
    cities: [
      'Agartala', 'Udaipur', 'Dharmanagar', 'Kailashahar', 'Belonia',
      'Khowai', 'Santirbazar', 'Sonamura', 'Sabroom', 'Amarpur',
      'Bishalgarh', 'Teliamura', 'Kamalpur', 'Ambassa', 'Gandacherra',
      'Kanchanpur', 'Panisagar', 'Kumarghat',
    ],
  },
  {
    code: '17',
    name: 'Meghalaya',
    type: 'state',
    capital: 'Shillong',
    cities: [
      'Shillong', 'Tura', 'Jowai', 'Nongstoin', 'Williamnagar', 'Baghmara',
      'Nongpoh', 'Mairang', 'Mawkyrwat', 'Khliehriat', 'Ampati', 'Resubelpara',
    ],
  },
  {
    code: '18',
    name: 'Assam',
    type: 'state',
    capital: 'Dispur',
    cities: [
      'Guwahati', 'Dispur', 'Silchar', 'Dibrugarh', 'Jorhat', 'Nagaon',
      'Tinsukia', 'Tezpur', 'Bongaigaon', 'Dhubri', 'Diphu', 'Karimganj',
      'Goalpara', 'Barpeta', 'Kokrajhar', 'Nalbari', 'Morigaon', 'Hojai',
      'Sivasagar', 'Charaideo', 'Biswanath', 'Dhemaji', 'North Lakhimpur',
      'Majuli', 'Udalguri', 'Baksa', 'Chirang', 'Hailakandi', 'Golaghat',
    ],
  },
  {
    code: '19',
    name: 'West Bengal',
    type: 'state',
    capital: 'Kolkata',
    cities: [
      'Kolkata', 'Howrah', 'Durgapur', 'Asansol', 'Siliguri', 'Malda',
      'Bardhaman', 'English Bazar', 'Baharampur', 'Krishnanagar', 'Ranaghat',
      'Chinsurah', 'Haldia', 'Raiganj', 'Balurghat', 'Jalpaiguri',
      'Cooch Behar', 'Alipurduar', 'Darjeeling', 'Kurseong', 'Kalimpong',
      'Purulia', 'Bankura', 'Bishnupur', 'Midnapore', 'Kharagpur', 'Tamluk',
      'Contai', 'Egra', 'Jhargram', 'Rampurhat', 'Suri', 'Bolpur',
    ],
  },
  {
    code: '20',
    name: 'Jharkhand',
    type: 'state',
    capital: 'Ranchi',
    cities: [
      'Ranchi', 'Jamshedpur', 'Dhanbad', 'Bokaro', 'Deoghar', 'Hazaribagh',
      'Giridih', 'Ramgarh', 'Medininagar', 'Chatra', 'Garhwa', 'Latehar',
      'Lohardaga', 'Gumla', 'Simdega', 'Khunti', 'Seraikela', 'Chaibasa',
      'Godda', 'Sahebganj', 'Pakur', 'Dumka', 'Jamtara', 'Koderma',
    ],
  },
  {
    code: '21',
    name: 'Odisha',
    type: 'state',
    capital: 'Bhubaneswar',
    cities: [
      'Bhubaneswar', 'Cuttack', 'Rourkela', 'Berhampur', 'Sambalpur', 'Puri',
      'Balasore', 'Bhadrak', 'Baripada', 'Jharsuguda', 'Bargarh', 'Nuapada',
      'Kalahandi', 'Rayagada', 'Nabarangpur', 'Koraput', 'Malkangiri',
      'Gajapati', 'Ganjam', 'Kandhamal', 'Boudh', 'Subarnapur', 'Bolangir',
      'Sonepur', 'Angul', 'Dhenkanal', 'Jajpur', 'Kendrapara',
      'Jagatsinghpur', 'Khordha', 'Nayagarh', 'Keonjhar',
    ],
  },
  {
    code: '22',
    name: 'Chhattisgarh',
    type: 'state',
    capital: 'Raipur',
    cities: [
      'Raipur', 'Bhilai', 'Bilaspur', 'Korba', 'Durg', 'Raigarh',
      'Jagdalpur', 'Ambikapur', 'Dhamtari', 'Mahasamund', 'Rajnandgaon',
      'Kanker', 'Kondagaon', 'Narayanpur', 'Bijapur', 'Sukma', 'Dantewada',
      'Balod', 'Bemetara', 'Balrampur', 'Surajpur', 'Surguja', 'Jashpur',
      'Mungeli', 'Kabirdham', 'Gaurella-Pendra-Marwahi',
    ],
  },
  {
    code: '23',
    name: 'Madhya Pradesh',
    type: 'state',
    capital: 'Bhopal',
    cities: [
      'Bhopal', 'Indore', 'Gwalior', 'Jabalpur', 'Ujjain', 'Sagar', 'Dewas',
      'Satna', 'Ratlam', 'Rewa', 'Katni', 'Singrauli', 'Chhindwara',
      'Shivpuri', 'Vidisha', 'Guna', 'Mandsaur', 'Neemuch', 'Damoh', 'Panna',
      'Tikamgarh', 'Chhatarpur', 'Datia', 'Bhind', 'Morena', 'Sheopur',
      'Shajapur', 'Agar Malwa', 'Rajgarh', 'Sehore', 'Raisen', 'Betul',
      'Harda', 'Narmadapuram', 'Narsinghpur', 'Seoni', 'Balaghat', 'Mandla',
      'Dindori', 'Anuppur', 'Umaria', 'Shahdol', 'Sidhi', 'Alirajpur',
      'Jhabua', 'Dhar', 'Khandwa', 'Khargone', 'Burhanpur',
    ],
  },
  {
    code: '24',
    name: 'Gujarat',
    type: 'state',
    capital: 'Gandhinagar',
    cities: [
      'Ahmedabad', 'Surat', 'Vadodara', 'Rajkot', 'Bhavnagar', 'Jamnagar',
      'Junagadh', 'Gandhinagar', 'Anand', 'Nadiad', 'Morbi', 'Bharuch',
      'Vapi', 'Navsari', 'Valsad', 'Porbandar', 'Veraval', 'Botad', 'Amreli',
      'Surendranagar', 'Godhra', 'Dahod', 'Patan', 'Mehsana', 'Palanpur',
      'Himmatnagar', 'Modasa', 'Bhuj', 'Mundra', 'Gandhidham', 'Rapar',
      'Bhachau', 'Anjar', 'Dwarka', 'Okha', 'Khambhalia', 'Dhoraji',
      'Upleta', 'Keshod', 'Mangrol', 'Kodinar', 'Una',
    ],
  },
  {
    code: '26',
    name: 'Dadra and Nagar Haveli and Daman and Diu',
    type: 'ut',
    capital: 'Daman',
    cities: ['Daman', 'Diu', 'Silvassa', 'Khanvel', 'Naroli', 'Dadra', 'Amli'],
  },
  {
    code: '27',
    name: 'Maharashtra',
    type: 'state',
    capital: 'Mumbai',
    cities: [
      'Mumbai', 'Pune', 'Nagpur', 'Thane', 'Navi Mumbai', 'Kalyan-Dombivli',
      'Vasai-Virar', 'Nashik', 'Chhatrapati Sambhajinagar', 'Solapur',
      'Amravati', 'Kolhapur', 'Sangli', 'Satara', 'Ratnagiri', 'Sindhudurg',
      'Raigad', 'Palghar', 'Beed', 'Latur', 'Dharashiv', 'Nanded',
      'Parbhani', 'Hingoli', 'Jalna', 'Jalgaon', 'Dhule', 'Nandurbar',
      'Buldhana', 'Akola', 'Washim', 'Yavatmal', 'Wardha', 'Gadchiroli',
      'Chandrapur', 'Bhandara', 'Gondia', 'Ahmednagar',
    ],
  },
  {
    code: '29',
    name: 'Karnataka',
    type: 'state',
    capital: 'Bengaluru',
    cities: [
      'Bengaluru', 'Mysuru', 'Hubballi', 'Dharwad', 'Mangaluru', 'Belagavi',
      'Kalaburagi', 'Davanagere', 'Ballari', 'Vijayapura', 'Shivamogga',
      'Tumakuru', 'Udupi', 'Chikkamagaluru', 'Hassan', 'Mandya',
      'Ramanagara', 'Kolar', 'Chikkaballapura', 'Yadgir', 'Raichur', 'Koppal',
      'Gadag', 'Haveri', 'Karwar', 'Madikeri', 'Chamarajanagar', 'Bagalkot',
      'Hosapete', 'Bidar', 'Chitradurga',
    ],
  },
  {
    code: '30',
    name: 'Goa',
    type: 'state',
    capital: 'Panaji',
    cities: [
      'Panaji', 'Margao', 'Vasco da Gama', 'Mapusa', 'Ponda', 'Bicholim',
      'Sanguem', 'Quepem', 'Canacona', 'Pernem', 'Valpoi', 'Dharbandora',
    ],
  },
  {
    code: '31',
    name: 'Lakshadweep',
    type: 'ut',
    capital: 'Kavaratti',
    cities: [
      'Kavaratti', 'Agatti', 'Amini', 'Andrott', 'Bitra', 'Chetlat',
      'Kadmat', 'Kalpeni', 'Kiltan', 'Minicoy',
    ],
  },
  {
    code: '32',
    name: 'Kerala',
    type: 'state',
    capital: 'Thiruvananthapuram',
    cities: [
      'Thiruvananthapuram', 'Kochi', 'Ernakulam', 'Kozhikode', 'Thrissur',
      'Kollam', 'Palakkad', 'Alappuzha', 'Malappuram', 'Kannur', 'Kasaragod',
      'Kalpetta', 'Thodupuzha', 'Pathanamthitta', 'Kottayam',
    ],
  },
  {
    code: '33',
    name: 'Tamil Nadu',
    type: 'state',
    capital: 'Chennai',
    cities: [
      'Chennai', 'Coimbatore', 'Madurai', 'Tiruchirappalli', 'Salem',
      'Tirunelveli', 'Tiruppur', 'Vellore', 'Erode', 'Thoothukudi',
      'Dindigul', 'Thanjavur', 'Kanchipuram', 'Chengalpattu', 'Virudhunagar',
      'Ramanathapuram', 'Sivaganga', 'Pudukkottai', 'Karur', 'Namakkal',
      'Krishnagiri', 'Dharmapuri', 'Perambalur', 'Ariyalur', 'Cuddalore',
      'Villupuram', 'Kallakurichi', 'Tiruvannamalai', 'Ranipet', 'Tirupathur',
      'Mayiladuthurai', 'Nagapattinam', 'Hosur', 'Nagercoil', 'Ooty',
    ],
  },
  {
    code: '34',
    name: 'Puducherry',
    type: 'ut',
    capital: 'Puducherry',
    cities: ['Puducherry', 'Karaikal', 'Mahe', 'Yanam'],
  },
  {
    code: '35',
    name: 'Andaman and Nicobar Islands',
    type: 'ut',
    capital: 'Port Blair',
    cities: [
      'Port Blair', 'Car Nicobar', 'Campbell Bay', 'Diglipur',
      'Mayabunder', 'Rangat', 'Ferrargunj', 'Hut Bay',
    ],
  },
  {
    code: '36',
    name: 'Telangana',
    type: 'state',
    capital: 'Hyderabad',
    cities: [
      'Hyderabad', 'Warangal', 'Nizamabad', 'Khammam', 'Karimnagar',
      'Ramagundam', 'Mahabubnagar', 'Nalgonda', 'Adilabad', 'Suryapet',
      'Jagtial', 'Sangareddy', 'Siddipet', 'Medak', 'Vikarabad',
      'Nagarkurnool', 'Wanaparthy', 'Gadwal', 'Narayanpet', 'Mulugu',
      'Kamareddy', 'Sircilla', 'Peddapalli', 'Kothagudem', 'Mancherial',
      'Secunderabad',
    ],
  },
  {
    code: '37',
    name: 'Andhra Pradesh',
    type: 'state',
    capital: 'Amaravati',
    cities: [
      'Amaravati', 'Visakhapatnam', 'Vijayawada', 'Guntur', 'Nellore',
      'Kurnool', 'Rajahmundry', 'Tirupati', 'Kadapa', 'Anantapur',
      'Chittoor', 'Eluru', 'Machilipatnam', 'Ongole', 'Srikakulam',
      'Vizianagaram', 'Bhimavaram', 'Narasaraopet', 'Proddatur', 'Adoni',
      'Madanapalle', 'Tenali', 'Gudivada', 'Nandyal', 'Hindupur',
      'Tadepalligudem', 'Chirala', 'Amalapuram', 'Kakinada',
    ],
  },
  {
    code: '38',
    name: 'Ladakh',
    type: 'ut',
    capital: 'Leh',
    cities: ['Leh', 'Kargil', 'Drass', 'Padum', 'Diskit', 'Nyoma'],
  },
];

// Legacy & special GST codes that may appear in older GSTINs
const LEGACY_OR_SPECIAL_CODE_ALIASES: Record<string, string> = {
  '25': '26', // Daman & Diu merged into 26
  '28': '37', // Old undivided Andhra Pradesh -> 37
};

const SPECIAL_CODES: Record<string, StateUT> = {
  '97': { code: '97', name: 'Other Territory', type: 'ut', cities: ['Other Territory'] },
  '99': { code: '99', name: 'Centre Jurisdiction', type: 'ut', cities: ['Centre Jurisdiction'] },
};

// All 36 State/UT names sorted alphabetically
export const ALL_STATE_NAMES: string[] = INDIA_STATES_UTS.map((s) => s.name).sort();

export function getStateCode(stateName: string): string {
  const normalized = (stateName || '').trim().toLowerCase();
  if (!normalized) return '';
  const found = INDIA_STATES_UTS.find((s) => s.name.toLowerCase() === normalized);
  if (found) return found.code;
  if (normalized === 'other territory') return '97';
  if (normalized === 'centre jurisdiction') return '99';
  return '';
}

export function getStateByCode(code: string): StateUT | undefined {
  const clean = (code || '').trim();
  const normalizedCode = LEGACY_OR_SPECIAL_CODE_ALIASES[clean] || clean;
  return (
    INDIA_STATES_UTS.find((s) => s.code === normalizedCode) ||
    SPECIAL_CODES[normalizedCode]
  );
}

export function getCitiesForState(stateName: string): string[] {
  const normalized = (stateName || '').trim().toLowerCase();
  const found = INDIA_STATES_UTS.find((s) => s.name.toLowerCase() === normalized);
  return found?.cities || [];
}

export function detectInterstate(
  buyerGstin: string,
  buyerState: string,
  sellerState: string,
  sellerGstin = ''
): { isInterstate: boolean; placeOfSupply: string; buyerStateCode: string } {
  let buyerStateCode = '';
  if (buyerGstin && buyerGstin.trim().length >= 2) {
    const gstinPrefix = buyerGstin.trim().substring(0, 2);
    const stateByGstin = getStateByCode(gstinPrefix);
    if (stateByGstin) {
      buyerStateCode = stateByGstin.code;
    }
  }

  if (!buyerStateCode && buyerState) {
    buyerStateCode = getStateCode(buyerState);
  }

  let sellerStateCode = '';
  if (sellerGstin && sellerGstin.trim().length >= 2) {
    const sellerPrefix = sellerGstin.trim().substring(0, 2);
    sellerStateCode = getStateByCode(sellerPrefix)?.code || '';
  }
  if (!sellerStateCode && sellerState) {
    sellerStateCode = getStateCode(sellerState);
  }

  const isInterstate =
    buyerStateCode !== '' &&
    sellerStateCode !== '' &&
    buyerStateCode !== sellerStateCode;

  const placeOfSupply = buyerStateCode
    ? getStateByCode(buyerStateCode)?.name || buyerState
    : buyerState || sellerState;

  return {
    isInterstate,
    placeOfSupply,
    buyerStateCode,
  };
}

export function checkB2CWarning(
  buyerGstin: string,
  buyerState: string,
  buyerAddress: string,
  taxableValue: number
): { warning: boolean; message: string } {
  const isUnregistered = !buyerGstin || buyerGstin.trim() === '';
  const isHighValue = taxableValue >= 50000;
  const missingAddress =
    !buyerState || !buyerAddress || buyerState.trim() === '' || buyerAddress.trim() === '';

  if (isUnregistered && isHighValue && missingAddress) {
    return {
      warning: true,
      message:
        'B2C Invoice ≥ ₹50,000 requires buyer address and state (Rule 46(e)). Please fill in buyer details.',
    };
  }

  return { warning: false, message: '' };
}