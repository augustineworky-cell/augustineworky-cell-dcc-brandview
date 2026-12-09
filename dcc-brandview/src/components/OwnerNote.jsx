export default function OwnerNote() {
  return (
    <div style={{display:'flex',alignItems:'center',gap:14,padding:14,borderRadius:16,background:'#fff',border:'1px solid #e5e7eb'}}>
      <img
        src="/sidharth.webp"
        alt="Sidharth Gupta"
        style={{width:56,height:56,borderRadius:'50%',objectFit:'cover',objectPosition:'top'}}
      />
      <div>
        <div style={{fontWeight:600}}>Sidharth Gupta</div>
        <div style={{fontSize:13,opacity:.7}}>Owner, DCC Supply Chain & Distribution</div>
      </div>
    </div>
  );
}
