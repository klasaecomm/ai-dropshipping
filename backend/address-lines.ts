// Numer domu w drugiej linii adresu: kasa Stripe pozwala wpisać ulicę („Ul. Przykładowa”) i osobno numer („12/3”).
// BFF sprawdza budynek tylko w pierwszej linii (druga idzie jako numer lokalu), więc odrzuciłby zamówienie („building:missing”).
// Gdy pierwsza linia nie ma żadnej cyfry, a druga ma — łączymy je w jedną: „Ul. Przykładowa 12/3”.
export function withBuildingInLine1(line1:string,line2?:string|null):{addressLine1:string;addressLine2?:string}{
 const first=line1.trim(),second=(line2??'').trim();
 if(!second)return {addressLine1:first};
 if(first&&!/\d/.test(first)&&/\d/.test(second))return {addressLine1:`${first} ${second}`};
 return {addressLine1:first,addressLine2:second};
}
